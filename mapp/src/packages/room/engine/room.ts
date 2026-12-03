/**
 * 房间与道具（原版第 3、4 节的搬运）：地板 / 地毯 / 三面墙 / 窗 / 尘埃 /
 * 猫爬架 / 猫窝 / 食盆水盆 / 绿植 / 毛线球 / 激光点。
 *
 * 所有物件挂在一个 root Group 下，页面卸载时 traverse 一遍就能把几何体和材质
 * 全部释放（贴图归 textures.ts 管，这里不碰）。
 *
 * 可交互物通过 `userData.interactType` 标记：bed / food / water / ball，
 * game.ts 的 raycast 命中后沿 parent 往上找这个标记，命中就等同于点了对应的按钮。
 */
import * as THREE from 'three-platformize'
import { rugTexture, woodFloorTexture } from './textures'

export type InteractType = 'bed' | 'food' | 'water' | 'ball'

export interface RoomBuild {
  /** 地面（激光笔用它做 raycast 平面） */
  floor: THREE.Mesh
  /** 可交互物件，raycast 时整体传入 */
  interactables: THREE.Object3D[]
  foodBowl: THREE.Object3D
  waterBowl: THREE.Object3D
  yarnBall: THREE.Mesh
  laserDot: THREE.Mesh
  laserGlow: THREE.PointLight
  /** 每帧动画：尘埃漂浮 / 毛线球物理 / 猫爬架吊球摆动 */
  update: (dt: number, t: number) => void
  /** 开关激光点（含点光源） */
  setLaserVisible: (active: boolean) => void
  dispose: () => void
}

const DUST_MOTES = 45

export function buildRoom(scene: THREE.Scene): RoomBuild {
  const root = new THREE.Group()
  scene.add(root)

  // --- 地板与地毯 ----------------------------------------------------------------
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(11, 11),
    new THREE.MeshStandardMaterial({ map: woodFloorTexture(), roughness: 0.62, metalness: 0.05 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  root.add(floor)

  const rug = new THREE.Mesh(
    new THREE.CylinderGeometry(2.15, 2.18, 0.028, 48),
    new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 0.95 }),
  )
  rug.position.set(0, 0.014, 0.2)
  rug.receiveShadow = true
  root.add(rug)

  // --- 墙与窗 --------------------------------------------------------------------
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xf7eee3, roughness: 0.9 })
  const sideWallMat = new THREE.MeshStandardMaterial({ color: 0xf1e4d6, roughness: 0.9 })

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(11, 5.5, 0.2), wallMat)
  backWall.position.set(0, 2.75, -4.5)
  backWall.receiveShadow = true
  root.add(backWall)

  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 5.5, 11), sideWallMat)
  leftWall.position.set(-5.5, 2.75, 0)
  leftWall.receiveShadow = true
  root.add(leftWall)

  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 5.5, 11), sideWallMat)
  rightWall.position.set(5.5, 2.75, 0)
  rightWall.receiveShadow = true
  root.add(rightWall)

  const trimMat = new THREE.MeshStandardMaterial({ color: 0xfffaf3, roughness: 0.6 })
  const trimBack = new THREE.Mesh(new THREE.BoxGeometry(11, 0.22, 0.24), trimMat)
  trimBack.position.set(0, 0.11, -4.48)
  root.add(trimBack)
  const trimLeft = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 11), trimMat)
  trimLeft.position.set(-5.48, 0.11, 0)
  root.add(trimLeft)

  const windowGroup = new THREE.Group()
  windowGroup.position.set(0.3, 2.6, -4.38)
  windowGroup.add(new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.1), new THREE.MeshBasicMaterial({ color: 0xcbe8ff })))
  const frameMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 })
  const frameTop = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.12, 0.12), frameMat)
  frameTop.position.y = 1.08
  const frameBot = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.14, 0.26), frameMat)
  frameBot.position.y = -1.08
  frameBot.castShadow = true
  const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.2, 0.12), frameMat)
  frameL.position.x = -1.34
  const frameR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.2, 0.12), frameMat)
  frameR.position.x = 1.34
  windowGroup.add(
    frameTop,
    frameBot,
    frameL,
    frameR,
    new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.1, 0.08), frameMat),
    new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 0.08), frameMat),
  )
  root.add(windowGroup)

  // --- 空气里的尘埃 --------------------------------------------------------------
  const moteGeo = new THREE.BufferGeometry()
  const motePos = new Float32Array(DUST_MOTES * 3)
  for (let i = 0; i < DUST_MOTES; i++) {
    motePos[i * 3] = (Math.random() - 0.5) * 6
    motePos[i * 3 + 1] = 0.3 + Math.random() * 3.2
    motePos[i * 3 + 2] = -3.5 + Math.random() * 5.5
  }
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3))
  const dustMotes = new THREE.Points(
    moteGeo,
    new THREE.PointsMaterial({ color: 0xfff7dc, size: 0.045, transparent: true, opacity: 0.55 }),
  )
  root.add(dustMotes)

  // --- 猫爬架 --------------------------------------------------------------------
  const catTree = new THREE.Group()
  catTree.position.set(2.9, 0, -2.6)
  const plushMat = new THREE.MeshStandardMaterial({ color: 0xe6d5c3, roughness: 0.92 })
  const sisalMat = new THREE.MeshStandardMaterial({ color: 0xc29b61, roughness: 0.95 })
  const treeBase = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 1.4), plushMat)
  treeBase.position.y = 0.06
  treeBase.castShadow = true
  treeBase.receiveShadow = true
  const post1 = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.1, 16), sisalMat)
  post1.position.set(-0.35, 0.65, 0.25)
  post1.castShadow = true
  const post2 = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.75, 16), sisalMat)
  post2.position.set(0.35, 0.95, -0.2)
  post2.castShadow = true
  const midPlat = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.1, 24), plushMat)
  midPlat.position.set(-0.35, 1.22, 0.25)
  midPlat.castShadow = true
  midPlat.receiveShadow = true
  const topPlat = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.12, 24), plushMat)
  topPlat.position.set(0.35, 1.85, -0.2)
  topPlat.castShadow = true
  topPlat.receiveShadow = true
  const pomString = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.35, 8), sisalMat)
  pomString.position.set(-0.35, 1.0, 0.65)
  const pomBall = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 16, 16),
    new THREE.MeshStandardMaterial({ color: 0xf472b6, roughness: 0.8 }),
  )
  pomBall.position.set(-0.35, 0.82, 0.65)
  pomBall.castShadow = true
  catTree.add(treeBase, post1, post2, midPlat, topPlat, pomString, pomBall)
  root.add(catTree)

  // --- 可交互物 ------------------------------------------------------------------
  const interactables: THREE.Object3D[] = []

  // 猫窝（点它就是「小憩」）
  const bedGroup = new THREE.Group()
  bedGroup.position.set(-2.4, 0, -1.5)
  const bedOuter = new THREE.Mesh(
    new THREE.TorusGeometry(0.65, 0.18, 16, 36),
    new THREE.MeshStandardMaterial({ color: 0xd8a48f, roughness: 0.9 }),
  )
  bedOuter.rotation.x = Math.PI / 2
  bedOuter.position.y = 0.16
  bedOuter.castShadow = true
  bedOuter.receiveShadow = true
  const bedInner = new THREE.Mesh(
    new THREE.CylinderGeometry(0.58, 0.58, 0.12, 32),
    new THREE.MeshStandardMaterial({ color: 0xfef3e8, roughness: 0.95 }),
  )
  bedInner.position.y = 0.07
  bedInner.receiveShadow = true
  bedGroup.add(bedOuter, bedInner)
  bedGroup.userData = { interactType: 'bed' as InteractType }
  interactables.push(bedGroup)
  root.add(bedGroup)

  // 食盆水盆底下的餐垫
  const matMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.02, 0.78),
    new THREE.MeshStandardMaterial({ color: 0xdce4e8, roughness: 0.85 }),
  )
  matMesh.position.set(-2.1, 0.01, 1.25)
  matMesh.receiveShadow = true
  root.add(matMesh)

  const createBowl = (colorHex: number, x: number, z: number, isWater = false) => {
    const g = new THREE.Group()
    g.position.set(x, 0.02, z)
    const outer = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.33, 0.15, 24, 1, true),
      new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.25, side: THREE.DoubleSide }),
    )
    outer.position.y = 0.075
    outer.castShadow = true
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.32, 0.03, 24),
      new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.25 }),
    )
    base.position.y = 0.015
    g.add(outer, base)

    let fillMesh: THREE.Mesh
    if (isWater) {
      fillMesh = new THREE.Mesh(
        new THREE.CircleGeometry(0.26, 24),
        new THREE.MeshStandardMaterial({
          color: 0x7dd3fc,
          roughness: 0.06,
          metalness: 0.28,
          transparent: true,
          opacity: 0.85,
        }),
      )
      fillMesh.rotation.x = -Math.PI / 2
      fillMesh.position.y = 0.11
    } else {
      fillMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.24, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: 0x7c4a25, roughness: 0.85 }),
      )
      fillMesh.scale.y = 0.35
      fillMesh.position.y = 0.06
    }
    g.add(fillMesh)
    g.userData = { fillMesh, interactType: (isWater ? 'water' : 'food') as InteractType }
    interactables.push(g)
    root.add(g)
    return g
  }

  const foodBowl = createBowl(0xf59e0b, -2.45, 1.25, false)
  const waterBowl = createBowl(0x38bdf8, -1.75, 1.25, true)

  // --- 绿植 ----------------------------------------------------------------------
  const plantGroup = new THREE.Group()
  plantGroup.position.set(-4.2, 0, -3.5)
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.24, 0.52, 20),
    new THREE.MeshStandardMaterial({ color: 0xd97757, roughness: 0.75 }),
  )
  pot.position.y = 0.26
  pot.castShadow = true
  plantGroup.add(pot)
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x4d8b55, roughness: 0.6 })
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), leafMat)
    const ang = (i / 7) * Math.PI * 2
    leaf.scale.set(0.6, 1.8, 0.35)
    leaf.position.set(Math.cos(ang) * 0.22, 0.68 + (i % 2) * 0.14, Math.sin(ang) * 0.22)
    leaf.rotation.z = -Math.cos(ang) * 0.5
    leaf.rotation.x = Math.sin(ang) * 0.5
    leaf.castShadow = true
    plantGroup.add(leaf)
  }
  root.add(plantGroup)

  // --- 毛线球（点它就是「玩球」） -------------------------------------------------
  const yarnBall = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 24, 24),
    new THREE.MeshStandardMaterial({ color: 0xf43f5e, roughness: 0.88 }),
  )
  yarnBall.position.set(1.3, 0.18, 1.1)
  yarnBall.castShadow = true
  yarnBall.userData = { interactType: 'ball' as InteractType, vel: new THREE.Vector3(0, 0, 0) }
  interactables.push(yarnBall)
  root.add(yarnBall)

  // --- 激光点 --------------------------------------------------------------------
  const laserDot = new THREE.Mesh(
    new THREE.CircleGeometry(0.08, 20),
    new THREE.MeshBasicMaterial({ color: 0xff1e38, transparent: true, opacity: 0.92 }),
  )
  laserDot.rotation.x = -Math.PI / 2
  laserDot.position.y = 0.032
  laserDot.visible = false
  root.add(laserDot)

  const laserGlow = new THREE.PointLight(0xff2244, 0, 1.6)
  laserGlow.position.y = 0.15
  root.add(laserGlow)

  // --- 每帧更新 ------------------------------------------------------------------
  const moteArray = moteGeo.attributes.position.array as Float32Array

  return {
    floor,
    interactables,
    foodBowl,
    waterBowl,
    yarnBall,
    laserDot,
    laserGlow,
    update: (dt: number, t: number) => {
      for (let i = 0; i < DUST_MOTES; i++) {
        moteArray[i * 3 + 1] += Math.sin(t * 0.7 + i) * 0.0012
        moteArray[i * 3] += Math.cos(t * 0.4 + i) * 0.0008
      }
      moteGeo.attributes.position.needsUpdate = true

      const bVel = yarnBall.userData.vel as THREE.Vector3
      if (bVel.lengthSq() > 0.0001) {
        yarnBall.position.x += bVel.x * dt
        yarnBall.position.z += bVel.z * dt
        yarnBall.rotation.z -= bVel.x * dt * 4.5
        yarnBall.rotation.x += bVel.z * dt * 4.5
        bVel.multiplyScalar(Math.pow(0.28, dt))
        if (yarnBall.position.x < -4.2 || yarnBall.position.x > 4.2) {
          bVel.x *= -0.7
          yarnBall.position.x = Math.max(-4.2, Math.min(4.2, yarnBall.position.x))
        }
        if (yarnBall.position.z < -3.6 || yarnBall.position.z > 3.6) {
          bVel.z *= -0.7
          yarnBall.position.z = Math.max(-3.6, Math.min(3.6, yarnBall.position.z))
        }
      }

      pomBall.position.x = -0.35 + Math.sin(t * 1.8) * 0.03
    },
    setLaserVisible: (active: boolean) => {
      laserDot.visible = active
      laserGlow.intensity = active ? 0.9 : 0
    },
    dispose: () => {
      const geometries = new Set<THREE.BufferGeometry>()
      const materials = new Set<THREE.Material>()
      root.traverse((obj) => {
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
      scene.remove(root)
      interactables.length = 0
    },
  }
}
