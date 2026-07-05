// ── 常量 ──────────────────────────────────────────────────────────────────────

/** 默认字体大小 */
const FONT_SIZE = 32;
/** 标注文字大小（<<interface>> / {abstract}） */
const ANNOTATION_FONT_SIZE = 22;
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

/** 类型：普通类 / 抽象类 / 接口 */
type ClassType = "normal" | "abstract" | "interface";

// ── 主题色 & 字体缓存（避免每次操作都跨线程请求，减少延迟） ──────────────────

let cachedBorderColor = "#cccccc";
let cachedFontFamily = "sans-serif";

async function refreshCache(): Promise<void> {
  try {
    const theme = await prg.settings_getGlobal("theme");
    const url = `/themes/${theme}.pg-theme`;
    const response = await prg.fetch(url);
    if (response.ok) {
      const text = await response.text();
      const match = text.match(/StageObjectBorder:\s*["']?([^"'\n]+)["']?/);
      if (match) { cachedBorderColor = match[1].trim(); }
    } else {
      throw new Error("theme fetch failed");
    }
  } catch {
    try {
      const themeMode = await prg.settings_getGlobal("themeMode");
      cachedBorderColor = themeMode === "light" ? "#333333" : "#cccccc";
    } catch { /* keep default */ }
  }
  try {
    const font = await prg.settings_getGlobal("defaultFontFamily");
    if (font && typeof font === "string" && font.trim()) {
      cachedFontFamily = font.trim();
    }
  } catch { /* keep default */ }
}

// 初始化时刷新一次缓存
await refreshCache();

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
  attributes: string;
  methods: string;
  classType: ClassType;
  borderColor: string;
  fontFamily: string;
}

interface SectionLayout {
  classNameH: number;
  attributesH: number;
  methodsH: number;
  totalW: number;
  totalH: number;
}

function calcUmlLayout(data: UmlData): SectionLayout {
  const { className, attributes, methods, classType, fontFamily } = data;
  const lh = FONT_SIZE * LINE_HEIGHT;
  const annotationLh = ANNOTATION_FONT_SIZE * LINE_HEIGHT;
  const memberLh = ANNOTATION_FONT_SIZE * LINE_HEIGHT; // 属性/方法区行高

  const classNameW = measureTextWidth(className || "Class", FONT_SIZE, fontFamily);
  const attrW = attributes ? measureTextWidth(attributes, ANNOTATION_FONT_SIZE, fontFamily) : 0;
  const methodW = methods ? measureTextWidth(methods, ANNOTATION_FONT_SIZE, fontFamily) : 0;
  let annotationW = 0;
  if (classType === "interface") {
    annotationW = measureTextWidth("<<interface>>", ANNOTATION_FONT_SIZE, fontFamily);
  } else if (classType === "abstract") {
    annotationW = measureTextWidth("{abstract}", ANNOTATION_FONT_SIZE, fontFamily);
  }

  const totalW = Math.max(MIN_WIDTH, Math.ceil(Math.max(classNameW, attrW, methodW, annotationW) + NODE_PADDING * 2));

  let classNameH: number;
  if (classType === "normal") {
    classNameH = Math.ceil(lh + NODE_PADDING * 2);
  } else {
    classNameH = Math.ceil(annotationLh + lh + NODE_PADDING * 2);
  }

  const attrLines = lineCount(attributes);
  const attributesH = attrLines > 0
    ? Math.ceil(attrLines * memberLh + NODE_PADDING * 2)
    : Math.ceil(EMPTY_SECTION_HEIGHT + NODE_PADDING);

  const methodLines = lineCount(methods);
  const methodsH = methodLines > 0
    ? Math.ceil(methodLines * memberLh + NODE_PADDING * 2)
    : Math.ceil(EMPTY_SECTION_HEIGHT + NODE_PADDING);

  const totalH = classNameH + attributesH + methodsH;
  return { classNameH, attributesH, methodsH, totalW, totalH };
}

// ── 渲染函数 ──────────────────────────────────────────────────────────────────

/**
 * pixelRatio = camera.scale × devicePixelRatio，由主程序传入。
 * 用它放大 OffscreenCanvas 分辨率，drawImage 时再缩回世界尺寸，
 * 从而在任意缩放级别下保持清晰。
 */
async function renderUmlClass(data: any, pixelRatio = 1): Promise<ImageBitmap> {
  const className: string = data.className ?? "Class";
  const attributes: string = data.attributes ?? "";
  const methods: string = data.methods ?? "";
  const classType: ClassType = data.classType ?? "normal";
  const borderColor: string = data.borderColor ?? "#cccccc";
  const fontFamily: string = data.fontFamily ?? "sans-serif";

  // 限制最大分辨率倍数，避免内存过大
  const pr = Math.min(Math.max(pixelRatio, 1), 8);

  const umlData: UmlData = { className, attributes, methods, classType, borderColor, fontFamily };
  const layout = calcUmlLayout(umlData);
  const { classNameH, attributesH, totalW, totalH } = layout;

  // 以 pr 倍分辨率渲染
  const canvasW = Math.ceil(totalW * pr);
  const canvasH = Math.ceil(totalH * pr);
  const canvas = new OffscreenCanvas(canvasW, canvasH);
  const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;

  // 整体缩放，让后续所有坐标仍用世界单位书写
  ctx.scale(pr, pr);

  const lh = FONT_SIZE * LINE_HEIGHT;
  const annotationLh = ANNOTATION_FONT_SIZE * LINE_HEIGHT;
  const half = BORDER_WIDTH / 2;
  const rw = totalW - BORDER_WIDTH;
  const rh = totalH - BORDER_WIDTH;
  const r = Math.min(NODE_ROUNDED_RADIUS, rw / 2, rh / 2);

  // 外边框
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

  // 分隔线1
  ctx.beginPath();
  ctx.moveTo(half, classNameH);
  ctx.lineTo(half + rw, classNameH);
  ctx.stroke();

  // 分隔线2
  ctx.beginPath();
  ctx.moveTo(half, classNameH + attributesH);
  ctx.lineTo(half + rw, classNameH + attributesH);
  ctx.stroke();

  ctx.fillStyle = borderColor;
  const cx = totalW / 2;

  // 类名区域
  if (classType === "normal") {
    ctx.font = `${FONT_SIZE}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(className || "Class", cx, classNameH / 2);
  } else if (classType === "interface") {
    const annotationCy = NODE_PADDING + annotationLh / 2;
    const classNameCy = NODE_PADDING + annotationLh + lh / 2;
    ctx.font = `${ANNOTATION_FONT_SIZE}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("<<interface>>", cx, annotationCy);
    ctx.font = `${FONT_SIZE}px ${fontFamily}`;
    ctx.fillText(className || "Class", cx, classNameCy);
  } else {
    // abstract
    const classNameCy = NODE_PADDING + lh / 2;
    const annotationCy = NODE_PADDING + lh + annotationLh / 2;
    ctx.font = `italic ${FONT_SIZE}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(className || "Class", cx, classNameCy);
    ctx.font = `${ANNOTATION_FONT_SIZE}px ${fontFamily}`;
    ctx.fillText("{abstract}", cx, annotationCy);
  }

  // 属性
  if (attributes && attributes.trim()) {
    ctx.font = `${ANNOTATION_FONT_SIZE}px ${fontFamily}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const lines = attributes.split("\n");
    const memberLh = ANNOTATION_FONT_SIZE * LINE_HEIGHT;
    const startY = classNameH + NODE_PADDING;
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], NODE_PADDING, startY + i * memberLh);
  }

  // 方法
  if (methods && methods.trim()) {
    ctx.font = `${ANNOTATION_FONT_SIZE}px ${fontFamily}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const lines = methods.split("\n");
    const memberLh = ANNOTATION_FONT_SIZE * LINE_HEIGHT;
    const startY = classNameH + attributesH + NODE_PADDING;
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], NODE_PADDING, startY + i * memberLh);
  }

  return createImageBitmap(canvas);
}

// ── 注册实体类型 ──────────────────────────────────────────────────────────────

const defaultData: UmlData = {
  className: "Class",
  attributes: "",
  methods: "",
  classType: "normal",
  borderColor: cachedBorderColor,
  fontFamily: cachedFontFamily,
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

// ── 辅助：更新实体数据和碰撞箱 ───────────────────────────────────────────────

async function applyEntityData(entity: any, newData: UmlData): Promise<void> {
  await entity.setCustomData(newData);
  const newLayout = calcUmlLayout(newData);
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
}

// ── 双击检测 + 分区编辑 ───────────────────────────────────────────────────────

let lastClickUuid = "";
let lastClickTime = 0;

await prg.entity_onClick(
  "uml-class",
  Comlink.proxy(async (payload: any) => {
    const uuid: string = await payload.uuid;
    const now = Date.now();

    const isDoubleClick = uuid === lastClickUuid && now - lastClickTime < DOUBLE_CLICK_MS;
    lastClickUuid = uuid;
    lastClickTime = now;
    if (!isDoubleClick) return;

    // customData 在 onClick payload 里是直接值，不需要 await
    const currentData: UmlData = payload.customData ?? {};
    const className: string = currentData.className ?? "Class";
    const attributes: string = currentData.attributes ?? "";
    const methods: string = currentData.methods ?? "";
    const classType: ClassType = currentData.classType ?? "normal";

    // 使用缓存的颜色和字体，避免跨线程延迟
    const borderColor = cachedBorderColor;
    const fontFamily = cachedFontFamily;

    const umlData: UmlData = { className, attributes, methods, classType, borderColor, fontFamily };
    const layout = calcUmlLayout(umlData);
    const relY: number = await payload.relativeWorldY;

    let newData: UmlData;

    if (relY < layout.classNameH) {
      const newClassName = await prg.dialog_input("编辑类名", "", {
        defaultValue: className,
        placeholder: "输入类名...",
        multiline: false,
      });
      if (newClassName === undefined) return;
      newData = { className: newClassName || "Class", attributes, methods, classType, borderColor, fontFamily };
    } else if (relY < layout.classNameH + layout.attributesH) {
      const newAttributes = await prg.dialog_input("编辑属性", "每行一个属性，例如：\n- name: String\n- age: int", {
        defaultValue: attributes,
        placeholder: "输入属性，每行一个...",
        multiline: true,
      });
      if (newAttributes === undefined) return;
      newData = { className, attributes: newAttributes, methods, classType, borderColor, fontFamily };
    } else {
      const newMethods = await prg.dialog_input("编辑方法", "每行一个方法，例如：\n+ getName(): String\n+ setAge(age: int): void", {
        defaultValue: methods,
        placeholder: "输入方法，每行一个...",
        multiline: true,
      });
      if (newMethods === undefined) return;
      newData = { className, attributes, methods: newMethods, classType, borderColor, fontFamily };
    }

    const project = await prg.tabs_getCurrentProject();
    if (!project) return;
    const stageManager = await project.stageManager;
    const entities: any[] = await (stageManager.getEntitiesByUUIDs([uuid]) as any);
    if (!entities || entities.length === 0) return;
    const entity = entities[0];
    if (!entity) return;
    await applyEntityData(entity, newData);
  }),
);

// ── 辅助：获取选中的 uml-class 实体 uuid 列表 ────────────────────────────────

async function getSelectedUmlUuids(): Promise<string[]> {
  const project = await prg.tabs_getCurrentProject();
  if (!project) return [];
  const stageManager = await project.stageManager;
  const selected: any[] = await (stageManager.getSelectedEntities() as any);
  if (!selected || selected.length === 0) return [];

  const umlUuids: string[] = [];
  for (let i = 0; i < selected.length; i++) {
    try {
      const typeName: string = await selected[i].typeName;
      if (typeName === "uml-class") {
        const uuid: string = await selected[i].uuid;
        umlUuids.push(uuid);
      }
    } catch { /* 非 ExtensionEntity，跳过 */ }
  }
  return umlUuids;
}

/** 对选中的 uml-class 实体批量切换 classType */
async function convertSelectedToType(newClassType: ClassType): Promise<void> {
  const umlUuids = await getSelectedUmlUuids();
  if (umlUuids.length === 0) {
    await prg.toast_warning("请先选中一个 UML 类图实体");
    return;
  }

  // 直接使用缓存，不重新请求主题，避免延迟
  const borderColor = cachedBorderColor;
  const fontFamily = cachedFontFamily;

  const project = await prg.tabs_getCurrentProject();
  if (!project) return;
  const stageManager = await project.stageManager;
  const entities: any[] = await (stageManager.getEntitiesByUUIDs(umlUuids) as any);
  if (!entities || entities.length === 0) return;

  for (const entity of entities) {
    if (!entity) continue;
    const cd = await entity.customData;
    const cur: UmlData = cd ?? {};
    const newData: UmlData = {
      className:  cur.className  ?? "Class",
      attributes: cur.attributes ?? "",
      methods:    cur.methods    ?? "",
      classType:  newClassType,
      borderColor,
      fontFamily,
    };
    await applyEntityData(entity, newData);
  }

  const label = newClassType === "normal" ? "普通类" : newClassType === "abstract" ? "抽象类" : "接口";
  await prg.toast_success(`已转换为${label}（共 ${entities.length} 个）`);
}

// ── 注册快捷键 ────────────────────────────────────────────────────────────────

async function getViewCenterLocation(): Promise<{ x: number; y: number }> {
  const project = await prg.tabs_getCurrentProject();
  if (!project) return { x: 0, y: 0 };
  const camera = await project.camera;
  const loc = await camera.location;
  return { x: await loc.x, y: await loc.y };
}

// 创建 UML 类图
await prg.keybinds_register(
  "create-uml-class",
  { $lucide: "RectangleHorizontal" },
  "m u c",
  Comlink.proxy(async () => {
    const loc = await getViewCenterLocation();
    await prg.entity_create(
      "uml-class",
      {
        className: "Class",
        attributes: "",
        methods: "",
        classType: "normal",
        borderColor: cachedBorderColor,
        fontFamily: cachedFontFamily,
      },
      loc,
    );
    await prg.toast_success("已创建 UML 类图（双击各区域编辑内容）");
  }),
);

// 转换为普通类
await prg.keybinds_register(
  "convert-uml-to-normal",
  { $lucide: "Square" },
  "m u 1",
  Comlink.proxy(async () => { await convertSelectedToType("normal"); }),
);

// 转换为抽象类
await prg.keybinds_register(
  "convert-uml-to-abstract",
  { $lucide: "SquareDashedBottom" },
  "m u 2",
  Comlink.proxy(async () => { await convertSelectedToType("abstract"); }),
);

// 转换为接口
await prg.keybinds_register(
  "convert-uml-to-interface",
  { $lucide: "SquareDashed" },
  "m u 3",
  Comlink.proxy(async () => { await convertSelectedToType("interface"); }),
);

export {};
