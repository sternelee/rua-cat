import { Purr } from "./audio.js";
import { drawMoonlight } from "./moonlight.js";
import { readPhoto } from "./photos.js";
import { OverheadCat } from "./cats/index.js";
import {
  HandChange,
  HandLayer,
  OverheadHand,
  TailHand,
  FurContact,
} from "./hands/index.js";
import {
  createCanvas,
  prepareContext,
  setWebgl,
  softBlur,
} from "./platform.js";
import { CATS } from "./manifest.js";

/**
 * 撸猫场景：由网页版 src/main.js 的交互与渲染循环移植而来。
 *
 * 与网页版的差别只在外围：
 *   - 指针事件换成触摸事件（坐标已是画布内 CSS px）
 *   - 没有键盘 / 全屏 / localStorage / aria，改由页面（React）承担
 *   - 阴影与手的柔边用 softBlur 代替 ctx.filter
 */
export function createScene(options) {
  const {
    canvas,
    width = 320,
    height = 200,
    dpr = 2,
    reduced = false,
    webgl = false,
    rasterScale = 1,
    topCrop = 0,
    onNotice = () => {},
    onReady = () => {},
    onError = () => {},
  } = options;

  setWebgl(webgl);
  const ctx = prepareContext(canvas.getContext("2d"), canvas);
  const layer = createCanvas(1, 1),
    shadow = createCanvas(1, 1);
  const shadowCtx = shadow.getContext("2d");
  const blendLayer = createCanvas(1, 1);
  const blendCtx = blendLayer.getContext("2d");
  const handChange = new HandChange(),
    posedHand = new HandLayer();
  const cat = new OverheadCat(layer),
    purr = new Purr();
  const furContact = new FurContact();

  const names = Object.fromEntries(CATS.map((item) => [item.id, item.label]));
  const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
  const follow = (a, b, dt, seconds) =>
    a + (b - a) * -Math.expm1(-dt / seconds);
  const smooth = (t) => t * t * (3 - 2 * t);
  const heldPressure = 0.9;
  const home = { u: 0.4, v: 0.555 };

  let hand, tailHand;
  let view = null,
    key = null,
    room = null,
    ready = false,
    request = 0,
    last = 0,
    paused = false,
    keyboard = false,
    keyTime = 0;
  let pointer = null,
    down = false,
    over = false,
    force = null;
  let mode = "rest",
    age = 0,
    origin = { ...home },
    startHeight = 0,
    retreat = 0;
  let pad = { ...home },
    target = { ...home },
    altitude = 0,
    pressure = heldPressure,
    vx = 0,
    vy = 0,
    tuck = 0;
  let lastPointer = null;
  let selected = CATS[0].id;
  let passedTip = false,
    tailAnchor = false,
    area = "back",
    keyTailStart = null,
    edgePointer = null,
    edgeMoved = false;
  let operator = null,
    previousInput = null,
    returningToBody = false;
  let catScale = 1,
    thickness = 1;
  let moonlit = false;
  let rafId = null,
    running = false;

  // ---------- 布局 ----------

  let size = { width, height, dpr, topCrop };

  function layout() {
    const r = size;
    if (r.width < 1 || r.height < 1) return;
    const density = Math.min(r.dpr || 1, 1.7, 2350 / Math.max(r.width, r.height));
    // 网页版横屏会裁掉舞台顶部 10%（--top-crop），画面整体上移
    const framedHeight = r.height / (1 - (r.topCrop || 0));
    const zoom = Math.max(r.width / 1517, framedHeight / 935);
    const roomW = 1517 * zoom,
      roomH = 935 * zoom,
      roomX = (r.width - roomW) / 2,
      roomY = (framedHeight - roomH) / 2 - (framedHeight - r.height);
    const baseW = roomW * 0.831,
      baseH = roomH * 0.831;
    const w = baseW * catScale,
      h = baseH * catScale;
    const x = roomX + roomW * 0.006 + (baseW - w) * 0.46;
    const y = roomY + (roomH - baseH) * 0.49 + (baseH - h) * 0.51;
    const kittenAmount = clamp((0.86 - catScale) / (0.86 - 0.65));
    const upperNeckExtra = (kittenAmount * clamp(baseW * 0.062, 24, 44)) / w;
    view = {
      width: r.width,
      height: r.height,
      dpr: density,
      x,
      y,
      w,
      h,
      roomX,
      roomY,
      roomW,
      roomH,
      baseW,
      kitten: catScale <= 0.79,
      upperNeckExtra,
      handWidth: baseW * 0.895,
      touchLift: Math.min(62, framedHeight * 0.215) + 40,
      reduced,
    };
    const sw = Math.round(r.width * density),
      sh = Math.round(r.height * density);
    if (canvas.width !== sw || canvas.height !== sh) {
      canvas.width = sw;
      canvas.height = sh;
      shadow.width = Math.max(1, Math.round(r.width * 0.28));
      shadow.height = Math.max(1, Math.round(r.height * 0.28));
    }
    if (ready) {
      reprojectPointer();
      paint(0.001);
    }
  }

  function reset() {
    handChange.reset();
    passedTip = false;
    tailAnchor = false;
    returningToBody = false;
    area = "back";
    keyTailStart = null;
    edgePointer = null;
    edgeMoved = false;
    operator = null;
    previousInput = null;
    pointer = null;
    down = true;
    keyboard = false;
    mode = "rest";
    pad = { ...home };
    target = { ...home };
    tuck = 0;
    lastPointer = null;
    force = null;
    pressure = heldPressure;
    altitude = 0;
    vx = 0;
    vy = 0;
    setOver(true);
  }

  // ---------- 载入 ----------

  function rasterWidth() {
    if (!view) return 640;
    return Math.round(
      clamp(view.w * view.dpr * rasterScale, 420, 960),
    );
  }

  async function choose(id) {
    selected = id;
    const ticket = ++request;
    try {
      const [photo, tailPhoto] = await Promise.all([
        readPhoto(id),
        readPhoto(id + "-tail"),
      ]);
      if (ticket !== request) return;
      if (!view) layout();
      cat.setCat(photo, tailPhoto, id, rasterWidth());
      key = id;
      reset();
      if (ready) paint(0.001);
      onNotice("已选择" + names[id]);
    } catch (error) {
      if (ticket === request) {
        onError(error);
        onNotice("猫咪图片加载失败。");
      }
    }
  }

  async function init() {
    try {
      const [background, open, grip] = await Promise.all(
        ["room", "hand-slim", "grip-slim"].map(readPhoto),
      );
      room = background;
      hand = new OverheadHand().load(open);
      tailHand = new TailHand().load(grip);
      let wanted;
      do {
        wanted = selected;
        await choose(wanted);
      } while (wanted !== selected);
      if (key !== selected) throw Error("cat not ready");
      ready = true;
      layout();
      onReady();
      start();
    } catch (error) {
      onError(error);
      onNotice("初始化失败，请重试。");
    }
  }

  // ---------- 输入 ----------

  function setOver(value) {
    over = value;
  }

  function point(p) {
    const lift = p.touch ? view.touchLift : 0;
    return {
      u: (p.x - view.x) / view.w,
      v: (p.y - view.y - lift) / view.h,
    };
  }

  function track(p) {
    const previous = mode;
    if (previous !== "stroke") {
      pad = { ...p };
      previousInput = operator;
      vx = 0;
      vy = 0;
      tuck = 0;
      if (previous !== "rest") {
        altitude = 0.77;
        pressure = 0;
      }
    }
    target = p;
    mode = "stroke";
  }

  function withdraw() {
    if (mode === "away" || mode === "withdraw") return;
    mode = "withdraw";
    age = 0;
    origin = { ...pad };
    startHeight = altitude;
    retreat = (view.height - view.y) / view.h + 0.36;
  }

  function reachBody(p, holding) {
    const w = view.w;
    const margin = holding ? clamp(w * 0.087, 34, 72) : clamp(w * 0.05, 21, 44);
    const upper = holding
      ? clamp(w * 0.17, 58, 149)
      : clamp(w * 0.125, 43, 112);
    return cat.reach(p, margin / w, upper / w, true, view.upperNeckExtra);
  }

  function tailPickup(p, fromBody) {
    const tail = cat.tail,
      w = view.w;
    const margin =
      (fromBody ? clamp(w * 0.087, 34, 72) : clamp(w * 0.05, 21, 44)) / w;
    if (fromBody && p.u <= tail.point(0.54, true).u + 0.018) {
      const near = tail.closest(p.u, p.v, cat.tailBase.at, 0.54);
      const above = clamp(
        ((near.v - p.v) * (935 / 1517)) / Math.max(0.001, near.distance),
      );
      const upper = Math.min(0.17, clamp(w * 0.17, 58, 149) / w);
      const lower = Math.min(0.103, margin * 1.2);
      if (near.distance <= near.radius + lower + (upper - lower) * smooth(above))
        return near;
    }
    const near = tail.closest(p.u, p.v);
    const directReach = fromBody
      ? Math.min(0.087, margin)
      : Math.min(0.05, margin * 0.7);
    if (near.at <= 0.075 || near.distance > near.radius + directReach)
      return null;
    if (!cat.unmap(p.u, p.v).zone) return near;
    if (
      near.at < 0.27 &&
      near.distance < near.radius + 0.002 &&
      cat.outline.near(cat, p.u, p.v).distance < 0.018
    )
      return near;
    return null;
  }

  function route(p) {
    const fromBody = over && mode === "stroke" && area !== "tail";
    edgePointer = null;
    edgeMoved = true;
    operator = { u: p.u, v: p.v };
    const tail = cat.tail;
    const baseX = cat.tailBaseX(),
      leftOfBase = p.u < baseX;
    if (leftOfBase && (tail.stroke || tailAnchor || passedTip)) {
      if (tail.stroke) previousInput = operator;
      tail.release();
      returningToBody = true;
      passedTip = false;
    }
    if (passedTip) {
      const hit = tail.closest(p.u, p.v);
      if (
        !cat.unmap(p.u, p.v).zone &&
        !(tail.releaseAge > 0.18 && hit.at > 0.08 && hit.distance < hit.radius)
      ) {
        setOver(false);
        if (mode !== "tail-open") withdraw();
        return;
      }
      passedTip = false;
    }
    if (!tail.stroke && p.u >= baseX + (returningToBody ? 0.014 : 0)) {
      const near = tailPickup(p, fromBody);
      if (near) {
        tail.grab(p, near, fromBody);
        tailAnchor = true;
        returningToBody = false;
        if (fromBody) previousInput = tail.gripPoint();
      }
    }
    if (tail.stroke) {
      tail.drag(p, force ?? 0.6);
      area = "tail";
      setOver(true);
      track(tail.gripPoint());
      return;
    }
    const contact = reachBody(p, over);
    if (!contact) {
      setOver(false);
      withdraw();
      return;
    }
    area = contact.zone;
    edgePointer = contact.snapped ? p : null;
    setOver(true);
    track(contact);
  }

  function reprojectPointer() {
    if (!lastPointer || keyboard || (!down && !over)) return;
    route(point(lastPointer));
    if (mode === "stroke") pad = { ...target };
  }

  function handle(p) {
    down = true;
    lastPointer = { x: p.x, y: p.y, touch: p.touch };
    // 网页版只在笔或能感知压力的触摸上启用笔压；普通手指保持默认力度
    force = typeof p.force === "number" && p.force > 0 && p.force < 0.98 ? clamp(p.force) : null;
    route(point(lastPointer));
  }

  function end() {
    cat.tail.release();
    passedTip = false;
    pointer = null;
    down = false;
    keyboard = false;
    lastPointer = null;
    edgePointer = null;
    setOver(false);
    withdraw();
  }

  // ---------- 每帧推进 ----------

  function move(dt) {
    age += dt;
    if (edgePointer && !edgeMoved && over && mode === "stroke") {
      const contact = reachBody(edgePointer, true);
      if (contact) {
        target = contact;
        area = contact.zone;
        if (!contact.snapped) edgePointer = null;
      } else {
        edgePointer = null;
        setOver(false);
        withdraw();
      }
    }
    edgeMoved = false;
    if (keyboard) {
      keyTime += dt;
      if (keyboard === "tail") {
        const f = smooth(clamp(keyTime / 2.55)),
          root = cat.tail.root,
          length = cat.tail.length + 0.034;
        const tipU = root.x + length * 0.923,
          tipV = (root.y + length * 0.385) / (935 / 1517);
        route({
          u: keyTailStart.u + (tipU - keyTailStart.u) * f,
          v: keyTailStart.v + (tipV - keyTailStart.v) * f,
        });
        if (keyTime >= 2.68) end();
      } else
        target = {
          u: 0.235 + 0.4 * (0.5 - 0.5 * Math.cos(keyTime * 1.7)),
          v: 0.55 + 0.046 * Math.sin(keyTime * 1.7),
        };
    }
    if (cat.tail.slipped()) {
      passedTip = true;
      cat.tail.release();
      setOver(false);
      pad = { ...cat.tail.releasePoint };
      target = { ...pad };
      mode = "tail-open";
      age = 0;
    }
    const constrained = cat.tail.stroke ? cat.tail.gripPoint() : null;
    const inputPoint = constrained ?? (keyboard === "back" ? target : operator);
    let desired = 0,
      height = 0;
    if (mode === "rest") {
      desired = heldPressure;
    } else if (mode === "stroke") {
      pad = constrained ?? { ...target };
      desired = force === null ? heldPressure : 0.86 + 0.13 * force;
    } else if (mode === "tail-open") {
      height = 0.46;
      if (age > 0.155) withdraw();
    } else if (mode === "withdraw") {
      const t = clamp(age / (reduced ? 0.18 : 0.34)),
        f = smooth(t);
      pad.u = origin.u + 0.026 * f;
      pad.v = origin.v + (retreat - origin.v) * f;
      height = startHeight + (1 - startHeight) * f;
      if (t === 1) mode = "away";
    } else height = 1;
    pressure = follow(pressure, desired, dt, desired > pressure ? 0.037 : 0.06);
    altitude = follow(altitude, height, dt, height > altitude ? 0.076 : 0.055);
    const tracking = mode === "stroke";
    const moving = tracking && previousInput && inputPoint;
    const dx = moving
      ? clamp((inputPoint.u - previousInput.u) / dt, -1.5, 1.5)
      : 0;
    const dy = moving
      ? clamp((inputPoint.v - previousInput.v) / dt, -1.6, 1.6)
      : 0;
    previousInput = tracking ? inputPoint : null;
    vx = follow(vx, dx, dt, 0.057);
    vy = follow(vy, dy, dt, 0.057);
    const pull = Math.tanh(8.3 * (vx * 0.63 + vy * 0.616 * 0.86));
    tuck = follow(tuck, mode === "stroke" ? pull : 0, dt, 0.089);
  }

  function poseHands(dt) {
    const tail = cat.tail,
      held = !!tail.stroke;
    let grip = null;
    if (held || handChange.held || handChange.move) {
      const t = tail.gripPoint();
      grip = tailHand;
      grip.configure(
        view,
        t,
        view.x + t.u * view.w,
        view.y + t.v * view.h,
        tail.amount,
        pressure,
        tail.slide,
        dt,
      );
    }
    return handChange.place(hand, grip, held, dt, view);
  }

  function tailContact(t, load) {
    return {
      u: t.ru,
      v: t.rv,
      zone: "tail",
      pressure: load * 0.74,
      dx: vx,
      dy: vy,
      axisX: t.tx,
      axisY: t.ty,
      length: 0.029,
      width: t.radius * 0.76,
      pads: [],
    };
  }

  function paint(dt) {
    const { width: w, height: h, dpr } = view;
    const rest = mode === "rest",
      visible = mode !== "away",
      touching = rest || mode === "stroke";
    const x = view.x + view.w * pad.u,
      y = view.y + view.h * pad.v;
    const edgeYaw = 0.45 * smooth(clamp((x / w - 0.75) / 0.19));
    const motionX = Math.tanh(4.6 * vx),
      motionY = Math.tanh(3.9 * vy);
    const tail = cat.tail;
    const onBody = touching && area !== "tail" && !tail.stroke;
    const pose = {
      x,
      y,
      pad,
      coat: onBody ? cat : null,
      dt,
      pressure,
      load: cat.state.load,
      lift: cat.state.lift,
      depth: onBody ? cat.tip.depth : 0,
      altitude,
      rest,
      tuck,
      angle: edgeYaw + 0.17 * motionX - 0.058 * motionY,
      motionX,
      motionY,
    };
    let input = null,
      blend = 0;
    if (visible) {
      hand.configure(view, pose);
      if (tail.stroke) {
        input = tailContact(tail.point(tail.at), pressure);
      } else {
        let pads = null;
        if (onBody) {
          pads = hand.contacts();
          if (view.upperNeckExtra) {
            const drop = cat.upperPadDrop(view, pad, pads);
            if (drop > 0) {
              hand.py += drop;
              for (const finger of pads) finger.y += drop;
            }
          }
        }
        const opening = handChange.held || !!handChange.move;
        blend = poseHands(dt);
        if (pads)
          input = cat.contact(
            view,
            opening ? hand.contacts() : pads,
            pressure * (1 - altitude),
            vx,
            vy,
            pad.u,
          );
        if (
          !input &&
          onBody &&
          opening &&
          returningToBody &&
          tail.releasePoint
        ) {
          const q = tailHand.q;
          tailHand.point(tailHand.layout.cx, tailHand.layout.cy, q);
          const tuft = tail.closest(
            (q[0] - view.x) / view.w,
            (q[1] - view.y) / view.h,
          );
          const support =
            1 -
            smooth(
              clamp(
                ((tuft.distance - tuft.feltRadius) * view.w) /
                  (0.035 * view.handWidth),
              ),
            );
          if (support > 0) input = tailContact(tuft, pressure * support);
        }
      }
    } else if (handChange.view) handChange.reset();
    cat.draw(view, input, dt);
    if (visible && tail.stroke) blend = poseHands(dt);
    if (tail.amount < 0.002 && !tail.stroke) {
      tailAnchor = false;
      returningToBody = false;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(room, view.roomX, view.roomY, view.roomW, view.roomH);
    const sw = shadow.width,
      sh = shadow.height;
    shadowCtx.setTransform(1, 0, 0, 1, 0, 0);
    shadowCtx.clearRect(0, 0, sw, sh);
    softBlur(shadowCtx, sw, sh, Math.max(0.8, view.w * 0.00135), (g) =>
      g.drawImage(layer, 0, 0, sw, sh),
    );
    shadowCtx.globalCompositeOperation = "source-in";
    shadowCtx.fillStyle = "#382316";
    shadowCtx.fillRect(0, 0, sw, sh);
    shadowCtx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 0.29;
    ctx.drawImage(shadow, view.w * 0.0018, view.h * 0.007, w, h);
    ctx.globalAlpha = 1;
    ctx.drawImage(layer, 0, 0, w, h);
    if (visible) {
      const drawGrip = (context) => {
        posedHand.draw(context, view, (g) => tailHand.drawSkin(g), 0);
      };
      if (blend > 0 && blend < 1) {
        if (
          blendLayer.width !== canvas.width ||
          blendLayer.height !== canvas.height
        ) {
          blendLayer.width = canvas.width;
          blendLayer.height = canvas.height;
        }
        blendCtx.setTransform(1, 0, 0, 1, 0, 0);
        blendCtx.drawImage(canvas, 0, 0);
        blendCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawGrip(blendCtx);
      }
      if (blend < 1) {
        if (hand.transition || hand.sleeveDrop > 1)
          posedHand.draw(ctx, view, (g) => hand.drawSkin(g), altitude);
        else hand.draw(ctx);
      }
      if (blend === 1) drawGrip(ctx);
      else if (blend > 0) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = blend;
        ctx.drawImage(blendLayer, 0, 0);
        ctx.restore();
      }
    }
    if (
      onBody &&
      input &&
      input.zone !== "tail" &&
      blend === 0 &&
      cat.longCoat
    ) {
      furContact.draw(ctx, view, layer, cat, hand, input, altitude);
    }
    if (moonlit) drawMoonlight(ctx, view);
    purr.update(input ? input.pressure : 0);
  }

  // ---------- 主循环 ----------

  const clock = () =>
    typeof performance !== "undefined" && performance.now
      ? performance.now()
      : Date.now();

  function frame(ms) {
    if (!running) return;
    schedule();
    const stamp = Number.isFinite(ms) ? ms : clock();
    if (!ready || !view || paused) {
      last = 0;
      return;
    }
    const elapsed = stamp - last;
    if (
      last &&
      elapsed < 32 &&
      (mode === "rest" || mode === "away") &&
      !cat.tailMoving(elapsed / 1000)
    )
      return;
    const dt = last ? clamp(elapsed / 1000, 0.001, 0.075) : 1 / 60;
    last = stamp;
    move(dt);
    paint(dt);
  }

  function schedule() {
    if (!running) return;
    if (typeof canvas.requestAnimationFrame === "function")
      rafId = canvas.requestAnimationFrame(frame);
    else rafId = setTimeout(() => frame(clock()), 16);
  }

  function start() {
    if (running) return;
    running = true;
    last = 0;
    schedule();
  }

  function stop() {
    running = false;
    if (rafId !== null && typeof canvas.cancelAnimationFrame === "function")
      canvas.cancelAnimationFrame(rafId);
    else if (rafId !== null) clearTimeout(rafId);
    rafId = null;
  }

  // ---------- 对外 API ----------

  return {
    init,
    choose,
    start,
    stop,
    isReady: () => ready,
    get selected() {
      return selected;
    },
    resize(next) {
      size = {
        width: next.width,
        height: next.height,
        dpr: next.dpr ?? size.dpr,
        topCrop: next.topCrop ?? 0,
      };
      layout();
    },
    setProportions(nextSize = 1, nextThickness = 1) {
      catScale = nextSize;
      thickness = nextThickness;
      cat.setThickness(thickness);
      layout();
    },
    setMoonlit(value) {
      moonlit = value;
      if (ready) paint(0.001);
    },
    setPaused(value) {
      paused = value;
      if (value) {
        end();
        last = 0;
        purr.update(0, true);
      } else if (purr.enabled) purr.resume();
    },
    press(p) {
      if (!ready) return;
      keyboard = false;
      pointer = 1;
      handle(p);
    },
    drag(p) {
      if (!ready) return;
      if (pointer !== null && pointer !== 1) return;
      if (p.touch && pointer === null) return;
      handle(p);
    },
    release() {
      if (!ready) return;
      end();
    },
    autoPet(kind = "back") {
      if (!ready) return;
      if (down) end();
      lastPointer = null;
      keyboard = kind === "tail" ? "tail" : "back";
      down = true;
      keyTime = 0;
      force = null;
      passedTip = false;
      if (keyboard === "tail") {
        keyTailStart = cat.tail.point(0.185);
        route(keyTailStart);
      } else {
        setOver(true);
        operator = { u: 0.235, v: 0.55 };
        track(operator);
      }
    },
    /** 调试用：把内部状态摊开，方便在控制台里看 */
    debugState() {
      return {
        mode,
        area,
        down,
        pointer,
        keyboard,
        pad: { ...pad },
        targeted: { ...target },
        tail: { stroke: !!cat.tail.stroke, amount: cat.tail.amount, at: cat.tail.at },
        altitude,
        pressure,
        ready,
      };
    },
    stopAutoPet() {
      if (keyboard) end();
    },
    async toggleSound() {
      return purr.toggle();
    },
    destroy() {
      stop();
      ready = false;
      if (purr.audio) purr.audio.destroy();
      if (purr.context) purr.context.close?.();
    },
  };
}
