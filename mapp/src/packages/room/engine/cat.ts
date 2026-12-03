/**
 * 程序化写实猫咪（原版 RealisticCatController）。
 *
 * 只保留程序化那一套：解剖比例的躯干 / 猫科颅骨 / 竖瞳眼睛 / 三角耳 / 胡须 /
 * 三节四肢 / 10 节尾巴 + 两层毛发壳层。原版的 GLB 导入整段去掉 —— 小程序里
 * 既没有 URL.createObjectURL，也没有本地文件选择器，GLTFLoader 所需的 DOM 解析
 * 也跑不通，留着只会是死代码。
 *
 * 贴图全部来自 textures.ts 的缓存：切毛色只换 map 引用，不重画。
 */
import * as THREE from 'three-platformize'
import { Coat, furBumpTexture, furShellAlphaTexture, furTexture, irisTexture } from './textures'

/** 毛色 -> 猫名（原版点毛色时同步换名字） */
export const COAT_NAMES: Record<Coat, string> = {
  orange: '橘宝',
  tuxedo: '奥利奥',
  blue: '蓝胖子',
  calico: '花花',
}

export const COATS: Coat[] = ['orange', 'tuxedo', 'blue', 'calico']

/** 躯干：把球体沿 z 轴分段缩放，做出臀 / 收腰 / 胸廓的猫科侧影 */
function createAnatomicalTorsoGeometry(): THREE.BufferGeometry {
  const segsZ = 28
  const segsR = 28
  const geo = new THREE.SphereGeometry(1, segsR, segsZ)
  const pos = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    let y = pos.getY(i)
    const z = pos.getZ(i)
    const t = (z + 1) * 0.5

    let rx = 0.215
    let ry = 0.205
    let yOffset = 0

    if (t < 0.3) {
      const k = t / 0.3
      rx *= 0.85 + 0.22 * Math.sin(k * Math.PI * 0.8)
      ry *= 0.85 + 0.2 * Math.sin(k * Math.PI * 0.8)
    } else if (t < 0.55) {
      // 收腰
      const k = (t - 0.3) / 0.25
      rx *= 1.0 - 0.11 * Math.sin(k * Math.PI)
      ry *= 0.98 - 0.1 * Math.sin(k * Math.PI)
      yOffset = 0.02 * Math.sin(k * Math.PI)
    } else {
      // 深胸 + 肩胛
      const k = (t - 0.55) / 0.45
      rx *= 0.96 + 0.12 * Math.sin(k * Math.PI * 0.7)
      ry *= 1.02 + 0.14 * Math.sin(k * Math.PI * 0.65)
      yOffset = -0.025 * Math.sin(k * Math.PI * 0.8)
    }

    if (y > 0) y *= 0.92
    pos.setXYZ(i, x * rx, y * ry + yOffset, z * 0.39)
  }
  geo.computeVertexNormals()
  return geo
}

/** 猫科颅骨：拉长、颧骨加宽、向前突出吻部 */
function createFelineSkullGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.165, 32, 26)
  const pos = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i)
    let y = pos.getY(i)
    let z = pos.getZ(i)

    z *= 1.12
    const cheekBoost = z > 0 && y < 0.03 ? 1.12 : 1.0
    x *= cheekBoost

    if (z > 0.08 && y < 0.04) {
      const snoutFactor = Math.max(0, (z - 0.08) / 0.11)
      z += snoutFactor * 0.055
      x *= 1.0 - snoutFactor * 0.26
      y -= snoutFactor * 0.015
    }
    if (y > 0.08 && z > 0.04) y *= 0.92
    pos.setXYZ(i, x, y, z)
  }
  geo.computeVertexNormals()
  return geo
}

export class RealisticCatController {
  readonly root: THREE.Group
  readonly bodyPivot: THREE.Group
  headGroup: THREE.Group
  tongue: THREE.Mesh
  /** FL / FR / BL / BR 四条腿的旋转枢轴 */
  legs: Record<string, THREE.Group> = {}
  tailSegments: THREE.Group[] = []
  eyes: Array<{ pupil: THREE.Mesh; eyelid: THREE.Mesh }> = []
  ears: Array<{ earPivot: THREE.Group; side: number; baseRotZ: number }> = []
  /** 可供 raycast 的身体部件（userData.catPart 标记 head / back / belly） */
  catMeshes: THREE.Mesh[] = []

  private coat: Coat
  private proceduralGroup: THREE.Group
  private furMat: THREE.MeshStandardMaterial
  private furShellMats: THREE.MeshStandardMaterial[]
  private irisMat: THREE.MeshStandardMaterial
  private disposed = false

  constructor(coat: Coat = 'orange') {
    this.coat = coat

    this.root = new THREE.Group()
    this.bodyPivot = new THREE.Group()
    this.bodyPivot.position.y = 0.43
    this.root.add(this.bodyPivot)

    // 注意：毛色贴图是缓存里的同一张，材质销毁时不要 dispose 它（textures 统一管）
    this.furMat = new THREE.MeshStandardMaterial({
      map: furTexture(coat),
      bumpMap: furBumpTexture(),
      bumpScale: 0.018,
      roughness: 0.88,
      metalness: 0.02,
    })
    // 两层毛壳：外稀内密，做出毛发轮廓的毛边
    this.furShellMats = [0.55, 0.35].map(
      (density, idx) =>
        new THREE.MeshStandardMaterial({
          map: furTexture(coat),
          alphaMap: furShellAlphaTexture(density),
          alphaTest: 0.32,
          transparent: true,
          opacity: idx === 0 ? 0.65 : 0.42,
          roughness: 0.92,
          depthWrite: false,
        }),
    )

    this.irisMat = new THREE.MeshStandardMaterial({
      map: irisTexture(coat),
      roughness: 0.22,
    })

    this.proceduralGroup = new THREE.Group()
    this.bodyPivot.add(this.proceduralGroup)
    this.buildProceduralCat()
  }

  /** 登记身体部件：参与 raycast，并标记部位 */
  private reg<T extends THREE.Mesh>(mesh: T, partName: string): T {
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.userData.catPart = partName
    this.catMeshes.push(mesh)
    return mesh
  }

  /** 给某个几何体套两层略大的毛壳（共享几何体，只缩放） */
  private addFurShells(parent: THREE.Object3D, geometry: THREE.BufferGeometry, scaleStep = 1.028) {
    this.furShellMats.forEach((mat, idx) => {
      const shell = new THREE.Mesh(geometry, mat)
      const s = Math.pow(scaleStep, idx + 1)
      shell.scale.set(s, s, s)
      parent.add(shell)
    })
  }

  /** 搭出整只猫，结果挂在 proceduralGroup 下 */
  private buildProceduralCat() {
    const g = this.proceduralGroup
    const furMat = this.furMat
    const noseMat = new THREE.MeshStandardMaterial({ color: 0xd97d87, roughness: 0.38, metalness: 0.05 })
    const pinkMat = new THREE.MeshStandardMaterial({ color: 0xe68894, roughness: 0.45 })
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x050506 })
    const corneaMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.04,
      metalness: 0.05,
      transparent: true,
      opacity: 0.26,
    })

    // --- 躯干 + 毛壳 -------------------------------------------------------------
    const torsoGeo = createAnatomicalTorsoGeometry()
    const torso = this.reg(new THREE.Mesh(torsoGeo, furMat), 'back')
    g.add(torso)
    this.addFurShells(torso, torsoGeo, 1.026)

    // 肚皮热区：完全透明，只为了 raycast 命中「肚皮」（翻滚时才好摸）
    const bellyHit = this.reg(
      new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 16, 12),
        new THREE.MeshStandardMaterial({ color: 0xf7efe4, roughness: 0.9, transparent: true, opacity: 0 }),
      ),
      'belly',
    )
    bellyHit.scale.set(0.95, 0.55, 1.7)
    bellyHit.position.set(0, -0.14, 0.0)
    bellyHit.castShadow = false
    g.add(bellyHit)

    // --- 脖子 + 颅骨 -------------------------------------------------------------
    const headGroup = new THREE.Group()
    headGroup.position.set(0, 0.16, 0.39)
    g.add(headGroup)

    const neckMesh = this.reg(new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.135, 0.16, 18), furMat), 'head')
    neckMesh.position.set(0, -0.05, -0.04)
    neckMesh.rotation.x = 0.55
    headGroup.add(neckMesh)

    const skullGeo = createFelineSkullGeometry()
    const skull = this.reg(new THREE.Mesh(skullGeo, furMat), 'head')
    headGroup.add(skull)
    this.addFurShells(skull, skullGeo, 1.024)

    // --- 吻部软垫 + 下巴 ---------------------------------------------------------
    const padL = this.reg(new THREE.Mesh(new THREE.SphereGeometry(0.044, 16, 14), furMat), 'head')
    padL.scale.set(1.0, 0.85, 1.15)
    padL.position.set(0.036, -0.038, 0.178)
    const padR = this.reg(new THREE.Mesh(new THREE.SphereGeometry(0.044, 16, 14), furMat), 'head')
    padR.scale.set(1.0, 0.85, 1.15)
    padR.position.set(-0.036, -0.038, 0.178)
    const chin = this.reg(new THREE.Mesh(new THREE.SphereGeometry(0.038, 14, 12), furMat), 'head')
    chin.scale.set(1.1, 0.7, 1.0)
    chin.position.set(0, -0.078, 0.15)
    headGroup.add(padL, padR, chin)

    // --- 三角鼻 + 舌头 -----------------------------------------------------------
    const nose = this.reg(new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.024, 3), noseMat), 'head')
    nose.rotation.x = Math.PI / 2
    nose.rotation.z = Math.PI
    nose.position.set(0, -0.014, 0.222)
    headGroup.add(nose)

    this.tongue = new THREE.Mesh(new THREE.SphereGeometry(0.028, 14, 12), pinkMat)
    this.tongue.scale.set(0.85, 0.3, 1.55)
    this.tongue.position.set(0, -0.068, 0.175)
    this.tongue.visible = false
    headGroup.add(this.tongue)

    // --- 杏仁眼：虹膜 + 竖瞳 + 角膜 + 眼皮 ---------------------------------------
    this.eyes = []
    ;[-1, 1].forEach((side) => {
      const eyePivot = new THREE.Group()
      eyePivot.position.set(side * 0.068, 0.036, 0.145)
      eyePivot.rotation.y = side * 0.28
      eyePivot.rotation.z = side * 0.16

      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.036, 20, 18), this.irisMat)
      iris.scale.set(1.12, 0.92, 0.65)
      eyePivot.add(iris)

      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.026, 16, 16), pupilMat)
      pupil.position.z = 0.017
      pupil.scale.set(0.24, 0.95, 0.45) // 竖瞳
      eyePivot.add(pupil)

      const cornea = new THREE.Mesh(new THREE.SphereGeometry(0.038, 18, 16), corneaMat)
      cornea.scale.set(1.12, 0.92, 0.72)
      eyePivot.add(cornea)

      const eyelid = new THREE.Mesh(
        new THREE.SphereGeometry(0.041, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.54),
        furMat,
      )
      eyelid.rotation.x = -Math.PI * 0.58
      eyePivot.add(eyelid)

      headGroup.add(eyePivot)
      this.eyes.push({ pupil, eyelid })
    })

    // --- 三角耳（粉色内耳） ------------------------------------------------------
    this.ears = []
    ;[-1, 1].forEach((side) => {
      const earPivot = new THREE.Group()
      earPivot.position.set(side * 0.105, 0.135, 0.0)
      earPivot.rotation.z = -side * 0.24
      earPivot.rotation.x = 0.12

      const earOuter = this.reg(new THREE.Mesh(new THREE.ConeGeometry(0.064, 0.135, 18), furMat), 'head')
      earOuter.position.y = 0.055
      earOuter.scale.set(1.0, 1.0, 0.58)

      const earInner = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.095, 14), pinkMat)
      earInner.position.set(0, 0.045, 0.02)
      earInner.scale.set(1.0, 1.0, 0.35)

      earPivot.add(earOuter, earInner)
      headGroup.add(earPivot)
      this.ears.push({ earPivot, side, baseRotZ: -side * 0.24 })
    })

    // --- 胡须 -------------------------------------------------------------------
    const whiskerMat = new THREE.MeshBasicMaterial({ color: 0xf7f2eb, transparent: true, opacity: 0.78 })
    const whiskerGeo = new THREE.CylinderGeometry(0.0014, 0.0006, 0.15, 4)
    ;[-1, 1].forEach((side) => {
      for (let w = -1; w <= 1; w++) {
        const wh = new THREE.Mesh(whiskerGeo, whiskerMat)
        wh.position.set(side * 0.105, -0.042 + w * 0.014, 0.165)
        wh.rotation.z = Math.PI / 2 + side * w * 0.12
        wh.rotation.y = -side * 0.26
        headGroup.add(wh)
      }
    })

    // --- 三节趾行四肢 -----------------------------------------------------------
    const legConfigs = [
      { name: 'FL', x: 0.095, z: 0.25, isHind: false },
      { name: 'FR', x: -0.095, z: 0.25, isHind: false },
      { name: 'BL', x: 0.102, z: -0.25, isHind: true },
      { name: 'BR', x: -0.102, z: -0.25, isHind: true },
    ]
    legConfigs.forEach((lc) => {
      const hip = new THREE.Group()
      hip.position.set(lc.x, -0.06, lc.z)

      const upper = this.reg(
        new THREE.Mesh(new THREE.CylinderGeometry(lc.isHind ? 0.068 : 0.055, 0.044, 0.19, 14), furMat),
        'back',
      )
      upper.position.y = -0.085
      upper.rotation.x = lc.isHind ? -0.28 : 0.12
      hip.add(upper)

      const lower = this.reg(new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.032, 0.18, 14), furMat), 'back')
      lower.position.set(0, -0.24, lc.isHind ? -0.04 : 0.01)
      lower.rotation.x = lc.isHind ? 0.38 : -0.08
      hip.add(lower)

      const paw = this.reg(new THREE.Mesh(new THREE.SphereGeometry(0.042, 14, 12), furMat), 'back')
      paw.scale.set(0.95, 0.62, 1.32)
      paw.position.set(0, -0.34, lc.isHind ? -0.01 : 0.025)
      hip.add(paw)

      g.add(hip)
      this.legs[lc.name] = hip
    })

    // --- 10 节尾巴 --------------------------------------------------------------
    let parentSeg: THREE.Object3D = g
    for (let i = 0; i < 10; i++) {
      const segPivot = new THREE.Group()
      if (i === 0) segPivot.position.set(0, 0.06, -0.37)
      else segPivot.position.set(0, 0.072, 0)
      const r = 0.036 - i * 0.0024
      const segMesh = this.reg(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.88, r, 0.082, 12), furMat), 'back')
      segMesh.position.y = 0.038
      segPivot.add(segMesh)
      parentSeg.add(segPivot)
      this.tailSegments.push(segPivot)
      parentSeg = segPivot
    }

    this.headGroup = headGroup
  }

  /** 换毛色：只换贴图引用（纹理按毛色缓存，不会重画） */
  setCoat(coat: Coat) {
    if (this.coat === coat) return
    this.coat = coat
    const fur = furTexture(coat)
    this.furMat.map = fur
    this.furMat.needsUpdate = true
    this.furShellMats.forEach((m) => {
      m.map = fur
      m.needsUpdate = true
    })
    this.irisMat.map = irisTexture(coat)
    this.irisMat.needsUpdate = true
  }

  getCoat(): Coat {
    return this.coat
  }

  /**
   * 释放几何体与材质。
   * 贴图（map / alphaMap / bumpMap）由 textures.ts 的缓存统一 dispose，
   * 这里只放材质本身，避免把缓存里的贴图提前销毁导致下次进页面变白。
   */
  dispose() {
    if (this.disposed) return
    this.disposed = true
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    this.bodyPivot.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (mesh.geometry) geometries.add(mesh.geometry)
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(mat)) mat.forEach((m) => materials.add(m))
      else if (mat) materials.add(mat)
    })
    geometries.forEach((geo) => {
      try {
        geo.dispose()
      } catch {}
    })
    materials.forEach((mat) => {
      try {
        mat.dispose()
      } catch {}
    })
    this.root.remove(this.bodyPivot)
    this.catMeshes.length = 0
    this.tailSegments.length = 0
    this.eyes.length = 0
    this.ears.length = 0
    this.legs = {}
  }
}
