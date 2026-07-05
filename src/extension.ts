// ── 常量 ──────────────────────────────────────────────────────────────────────

/** 默认字体大小 */
const FONT_SIZE = 32;
/** 内边距 */
const NODE_PADDING = 14;
/** 圆角半径 */
const NODE_ROUNDED_RADIUS = 8;
/** 边框宽度 */
const BORDER_WIDTH = 2;
/** 行高倍数 */
const LINE_HEIGHT = 1.5;
/** 最小宽度 */
const MIN_WIDTH = 200;
/** 双击判定时间窗口（ms） */
const DOUBLE_CLICK_MS = 400;
/** 空区域的最小高度（半行文字高度） */
const EMPTY_SECTION_HEIGHT = (FONT_SIZE * LINE_HEIGHT) / 2;

// ── 主题色获取 ────────────────────────────────────────────────────────────────

async function getStageObjectBorderColor(): Promise<string> {
  try {
    const theme = await prg.settings_getGlobal("theme");
    const url = `/themes/${theme}.pg-theme`;
    const response = await prg.fetch(url);
    if (response.ok) {
      const text = await response.text();
      const match = text.match(/StageObjectBorder:\s*["']?([^"'\n]+)["']?/);
      if (match) return match[1].trim();
    }
  } catch { /* ignore */ }
  try {
    const themeMode = await prg.settings_getGlobal("themeMode");
    return themeMode === "light" ? "#333333" : "#cccccc";
  } catch {
    return "#cccccc";
  }
}

async function getDefaultFontFamily(): Promise<string> {
  try {
    const font = await prg.settings_getGlobal("defaultFontFamily");
    if (font && typeof font === "string" && font.trim()) return font.trim();
  } catch { /* ignore */ }
  return "sans-serif";
}

// ── 文字测量工具 ──────────────────────────────────────────────────────────────

function measureTextWidth(text: string, fontSize: number, fontFamily: string): number {
  const canvas = new OffscreenCanvas(1, 1);
  const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
  ctx.font = `${fontSize}px ${fontFamily}`;
  const lines = text.split("\n");
  let maxWidth = 0;
  for (const line of lines) {
    const w = ctx.measureText(line || " ").width;
    if (w > maxWidth) maxWidth = w;
  }
  return maxWidth;
}

function lineCount(text: string): number {
  if (!text || text.trim() === "") return 0;
  return text.split("\n").length;
}

// ── UML 类图尺寸计算 ──────────────────────────────────────────────────────────

interface UmlData {
  className: string;
  attributes: string;  // 多行文本，每行一个属性
  methods: string;     // 多行文本，每行一个方法
  borderColor: string;
  fontFamily: string;
}

interface SectionLayout {
  /** 类名区域高度 */
  classNameH: number;
  /** 属性区域高度 */
  attributesH: number;
  /** 方法区域高度 */
  methodsH: number;
  /** 总宽度 */
  totalW: number;
  /** 总高度 */
  totalH: number;
}

function calcUmlLayout(data: UmlData): SectionLayout {
  const { className, attributes, methods, fontFamily } = data;
  const lh = FONT_SIZE * LINE_HEIGHT;

  // 计算各区域宽度需求
  const classNameW = measureTextWidth(className || "Class", FONT_SIZE, fontFamily);
  const attrW = attributes ? measureTextWidth(attributes, FONT_SIZE, fontFamily) : 0;
  const methodW = methods ? measureTextWidth(methods, FONT_SIZE, fontFamily) : 0;

  const totalW = Math.max(MIN_WIDTH, Math.ceil(Math.max(classNameW, attrW, methodW) + NODE_PADDING * 2));

  // 类名区域：单行居中
  const classNameH = Math.ceil(lh + NODE_PADDING * 2);

  // 属性区域
  const attrLines = lineCount(attributes);
  const attributesH = attrLines > 0
    ? Math.ceil(attrLines * lh + NODE_PADDING * 2)
    : Math.ceil(EMPTY_SECTION_HEIGHT + NODE_PADDING);

  // 方法区域
  const methodLines = lineCount(methods);
  const methodsH = methodLines > 0
    ? Math.ceil(methodLines * lh + NODE_PADDING * 2)
    : Math.ceil(EMPTY_SECTION_HEIGHT + NODE_PADDING);

  const totalH = classNameH + attributesH + methodsH;

  return { classNameH, attributesH, methodsH, totalW, totalH };
}

// ── 渲染函数 ──────────────────────────────────────────────────────────────────

async function renderUmlClass(data: any): Promise<ImageBitmap> {
  const className: string = data.className ?? "Class";
  const attributes: string = data.attributes ?? "";
  const methods: string = data.methods ?? "";
  const borderColor: string = data.borderColor ?? "#cccccc";
  const fontFamily: string = data.fontFamily ?? "sans-serif";

  const umlData: UmlData = { className, attributes, methods, borderColor, fontFamily };
  const layout = calcUmlLayout(umlData);
  const { classNameH, attributesH, methodsH, totalW, totalH } = layout;

  const canvas = new OffscreenCanvas(totalW, totalH);
  const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
  const lh = FONT_SIZE * LINE_HEIGHT;
  const half = BORDER_WIDTH / 2;

  // ── 绘制外边框（圆角矩形） ──
  const rw = totalW - BORDER_WIDTH;
  const rh = totalH - BORDER_WIDTH;
  const r = Math.min(NODE_ROUNDED_RADIUS, rw / 2, rh / 2);

  ctx.beginPath();
  ctx.moveTo(half + r, half);
  ctx.lineTo(half + rw - r, half);
  ctx.arcTo(half + rw, half, half + rw, half + r, r);
  ctx.lineTo(half + rw, half + rh - r);
  ctx.arcTo(half + rw, half + rh, half + rw - r, half + rh, r);
  ctx.lineTo(half + r, half + rh);
  ctx.arcTo(half, half + rh, half, half + rh - r, r);
  ctx.lineTo(half, half + r);
  ctx.arcTo(half, half, half + r, half, r);
  ctx.closePath();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = BORDER_WIDTH;
  ctx.stroke();

  // ── 绘制第一条分隔线（类名 / 属性之间） ──
  const line1Y = classNameH;
  ctx.beginPath();
  ctx.moveTo(half, line1Y);
  ctx.lineTo(half + rw, line1Y);
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = BORDER_WIDTH;
  ctx.stroke();

  // ── 绘制第二条分隔线（属性 / 方法之间） ──
  const line2Y = classNameH + attributesH;
  ctx.beginPath();
  ctx.moveTo(half, line2Y);
  ctx.lineTo(half + rw, line2Y);
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = BORDER_WIDTH;
  ctx.stroke();

  ctx.fillStyle = borderColor;
  ctx.font = `${FONT_SIZE}px ${fontFamily}`;

  // ── 绘制类名（居中） ──
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(className || "Class", totalW / 2, classNameH / 2);

  // ── 绘制属性（左对齐） ──
  if (attributes && attributes.trim()) {
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const attrLines = attributes.split("\n");
    const attrStartY = classNameH + NODE_PADDING;
    for (let i = 0; i < attrLines.length; i++) {
      ctx.fillText(attrLines[i], NODE_PADDING, attrStartY + i * lh);
    }
  }

  // ── 绘制方法（左对齐） ──
  if (methods && methods.trim()) {
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const methodLines = methods.split("\n");
    const methodStartY = classNameH + attributesH + NODE_PADDING;
    for (let i = 0; i < methodLines.length; i++) {
      ctx.fillText(methodLines[i], NODE_PADDING, methodStartY + i * lh);
    }
  }

  return createImageBitmap(canvas);
}

// ── 获取初始值 ────────────────────────────────────────────────────────────────

const initialBorderColor = await getStageObjectBorderColor();
const initialFontFamily = await getDefaultFontFamily();

// ── 注册实体类型 ──────────────────────────────────────────────────────────────

const defaultData: UmlData = {
  className: "Class",
  attributes: "",
  methods: "",
  borderColor: initialBorderColor,
  fontFamily: initialFontFamily,
};

const initLayout = calcUmlLayout(defaultData);

function makeCollisionBox(w: number, h: number, x = 0, y = 0) {
  return {
    _: "CollisionBox",
    shapes: [{ _: "Rectangle", location: { _: "Vector", x, y }, size: { _: "Vector", x: w, y: h } }],
  } as any;
}

await prg.entity_registerType(
  "uml-class",
  defaultData,
  makeCollisionBox(initLayout.totalW, initLayout.totalH),
  Comlink.proxy(renderUmlClass),
);

// ── 双击检测 + 分区编辑 ───────────────────────────────────────────────────────

let lastClickUuid = "";
let lastClickTime = 0;

await prg.entity_onClick(
  "uml-class",
  Comlink.proxy(async (payload: any) => {
    const uuid: string = await payload.uuid;
    const now = Date.now();

    // 双击检测
    const isDoubleClick = uuid === lastClickUuid && now - lastClickTime < DOUBLE_CLICK_MS;
    lastClickUuid = uuid;
    lastClickTime = now;

    if (!isDoubleClick) return;

    // 获取当前数据
    const currentData: UmlData = payload.customData ?? {};
    const className: string = currentData.className ?? "Class";
    const attributes: string = currentData.attributes ?? "";
    const methods: string = currentData.methods ?? "";

    // 获取最新主题色和字体
    const borderColor = await getStageObjectBorderColor();
    const fontFamily = await getDefaultFontFamily();

    // 计算当前布局，判断点击区域
    const umlData: UmlData = { className, attributes, methods, borderColor, fontFamily };
    const layout = calcUmlLayout(umlData);

    // relativeWorldY 是相对于实体左上角的 Y 坐标
    const relY: number = await payload.relativeWorldY;

    let newData: UmlData;

    if (relY < layout.classNameH) {
      // 点击了类名区域
      const newClassName = await prg.dialog_input("编辑类名", "", {
        defaultValue: className,
        placeholder: "输入类名...",
        multiline: false,
      });
      if (newClassName === undefined) return;
      newData = { className: newClassName || "Class", attributes, methods, borderColor, fontFamily };
    } else if (relY < layout.classNameH + layout.attributesH) {
      // 点击了属性区域
      const newAttributes = await prg.dialog_input("编辑属性", "每行一个属性，例如：\n- name: String\n- age: int", {
        defaultValue: attributes,
        placeholder: "输入属性，每行一个...",
        multiline: true,
      });
      if (newAttributes === undefined) return;
      newData = { className, attributes: newAttributes, methods, borderColor, fontFamily };
    } else {
      // 点击了方法区域
      const newMethods = await prg.dialog_input("编辑方法", "每行一个方法，例如：\n+ getName(): String\n+ setAge(age: int): void", {
        defaultValue: methods,
        placeholder: "输入方法，每行一个...",
        multiline: true,
      });
      if (newMethods === undefined) return;
      newData = { className, attributes, methods: newMethods, borderColor, fontFamily };
    }

    // 找到实体并更新
    const project = await prg.tabs_getCurrentProject();
    if (!project) return;

    const stageManager = await project.stageManager;
    const entities: any[] = await (stageManager.getEntitiesByUUIDs([uuid]) as any);
    if (!entities || entities.length === 0) return;

    const entity = entities[0];
    if (!entity) return;

    // 更新 customData（触发重渲染）
    await entity.setCustomData(newData);

    // 重新计算布局并更新 collisionBox
    const newLayout = calcUmlLayout(newData);

    // 获取当前位置（保持不变）
    const collisionBox = await entity.collisionBox;
    const currentRect = await collisionBox.getRectangle();
    const currentLoc = await currentRect.location;
    const locX = await currentLoc.x;
    const locY = await currentLoc.y;

    entity.collisionBox = {
      _: "CollisionBox",
      shapes: [{
        _: "Rectangle",
        location: { _: "Vector", x: locX, y: locY },
        size: { _: "Vector", x: newLayout.totalW, y: newLayout.totalH },
      }],
    } as any;
  }),
);

// ── 注册快捷键（创建 UML 类图实体） ──────────────────────────────────────────

async function getViewCenterLocation(): Promise<{ x: number; y: number }> {
  const project = await prg.tabs_getCurrentProject();
  if (!project) return { x: 0, y: 0 };
  const camera = await project.camera;
  const loc = await camera.location;
  return { x: await loc.x, y: await loc.y };
}

await prg.keybinds_register(
  "create-uml-class",
  { $lucide: "RectangleHorizontal" },
  "m u c",
  Comlink.proxy(async () => {
    const loc = await getViewCenterLocation();
    const borderColor = await getStageObjectBorderColor();
    const fontFamily = await getDefaultFontFamily();
    await prg.entity_create(
      "uml-class",
      { className: "Class", attributes: "", methods: "", borderColor, fontFamily },
      loc,
    );
    await prg.toast_success("已创建 UML 类图（双击各区域编辑内容）");
  }),
);

export {};

