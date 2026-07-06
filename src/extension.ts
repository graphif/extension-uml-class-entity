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

// ── PlantUML 解析与生成 ───────────────────────────────────────────────────────

/**
 * PlantUML 解析结果：一个类/接口的定义
 */
interface PlantUmlClass {
  name: string;
  classType: ClassType;
  attributes: string[];
  methods: string[];
}

/**
 * PlantUML 解析结果：一条连线
 */
interface PlantUmlEdge {
  from: string;
  to: string;
  lineType: "solid" | "dashed";
  /** target 端箭头类型，对应 project-graph 的 arrowType 字段 */
  arrowType: string;
  /** 连线上的文字标签 */
  label: string;
}

/**
 * PlantUML 解析结果
 */
interface PlantUmlParseResult {
  classes: PlantUmlClass[];
  edges: PlantUmlEdge[];
}

/**
 * 解析 PlantUML 类图代码
 * 支持：
 *   class / abstract class / abstract / interface 声明
 *   类体 { ... } 中的属性和方法（以 () 结尾为方法，否则为属性）
 *   连线：
 *     A --|> B   实线继承（空心三角箭头）
 *     A ..|> B   虚线实现（空心三角箭头）
 *     A --> B    实线依赖/关联（燕尾箭头）
 *     A ..> B    虚线依赖（燕尾箭头）
 *     A --* B    实线组合（实心菱形，在 source 端）
 *     A --o B    实线聚合（空心菱形，在 source 端）
 *     A -- B     实线关联（燕尾箭头）
 *     A .. B     虚线关联（燕尾箭头）
 *     A <|-- B   反向继承（等价于 B --|> A）
 *     A <|.. B   反向实现（等价于 B ..|> A）
 *     A --> B : label  带标签的连线
 */
function parsePlantUml(code: string): PlantUmlParseResult {
  const classes: PlantUmlClass[] = [];
  const edges: PlantUmlEdge[] = [];

  // 去掉 @startuml / @enduml 包裹
  const lines = code
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("'") && !l.startsWith("@"));

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // ── 类/接口声明 ──────────────────────────────────────────────────────────
    // 匹配：[abstract] class Name [extends/implements ...] [{]
    //       abstract Name [{]
    //       interface Name [{]
    const classMatch = line.match(
      /^(abstract\s+class|abstract|interface|class)\s+([\w$]+)(?:\s+(?:extends|implements)\s+[\w$,\s]+)?(\s*\{)?/,
    );
    if (classMatch) {
      const keyword = classMatch[1].trim();
      const name = classMatch[2];
      let classType: ClassType = "normal";
      if (keyword === "interface") classType = "interface";
      else if (keyword === "abstract" || keyword === "abstract class") classType = "abstract";

      const attributes: string[] = [];
      const methods: string[] = [];

      // 如果同行有 { 或者下一行有 {，则解析类体
      const hasBrace = classMatch[3] !== undefined || (i + 1 < lines.length && lines[i + 1].trim() === "{");
      if (hasBrace) {
        if (!classMatch[3]) i++; // 跳过单独的 { 行
        i++;
        while (i < lines.length && lines[i] !== "}") {
          const member = lines[i].trim();
          if (member.length > 0 && !member.startsWith("'")) {
            // 去掉访问修饰符前缀（+/-/#/~）
            const cleanMember = member.replace(/^[+\-#~]\s*/, "");
            // 判断是方法还是属性：包含 () 的是方法
            if (cleanMember.includes("(")) {
              methods.push(member);
            } else {
              attributes.push(member);
            }
          }
          i++;
        }
      }

      classes.push({ name, classType, attributes, methods });
      i++;
      continue;
    }

    // ── 连线声明 ─────────────────────────────────────────────────────────────
    // 支持格式：A <关系符> B [: label]
    // 关系符模式（从左到右）：
    //   --|>  ..|>  -->  ..>  --*  --o  --  ..  <|--  <|..  <--  <..  *--  o--
    // 通用正则：捕获 from、关系符、to、可选label
    const edgeMatch = line.match(
      /^([\w$]+)\s*((?:<\|?|[<>*o])?(?:--|\.\.)(?:[|>*o]?>?))\s*([\w$]+)(?:\s*:\s*(.+))?$/,
    );
    if (edgeMatch) {
      const rawFrom = edgeMatch[1];
      const rel = edgeMatch[2];
      const rawTo = edgeMatch[3];
      const rawLabel = edgeMatch[4]?.trim() ?? "";

      // 判断线型：含 .. 为虚线，含 -- 为实线
      const lineType: "solid" | "dashed" = rel.includes("..") ? "dashed" : "solid";

      let from = rawFrom;
      let to = rawTo;
      let arrowType = "default";

      if (rel.includes("<|") || rel.includes("|>")) {
        // 继承/泛化 (--|>) 或 实现 (..|>) → 空心三角箭头
        if (rel.startsWith("<|")) {
          from = rawTo;
          to = rawFrom;
        }
        arrowType = "hollow-triangle";
      } else if (rel.includes("*")) {
        // 组合 (--*) → 实心菱形（在 source 端）
        if (rel.startsWith("*")) {
          from = rawTo;
          to = rawFrom;
        }
        arrowType = "filled-diamond";
      } else if (rel.includes("o")) {
        // 聚合 (--o) → 空心菱形（在 source 端）
        if (rel.startsWith("o")) {
          from = rawTo;
          to = rawFrom;
        }
        arrowType = "hollow-diamond";
      } else if (rel.includes("<") || rel.includes(">")) {
        // 依赖/关联（带箭头）→ 燕尾箭头
        if (rel.startsWith("<")) {
          from = rawTo;
          to = rawFrom;
        }
        arrowType = "default";
      } else {
        // 纯 -- 或 .. → 燕尾箭头
        arrowType = "default";
      }

      // 只使用用户手动写的标签，不自动生成语义文字
      const label = rawLabel;
      edges.push({ from, to, lineType, arrowType, label });
      i++;
      continue;
    }

    i++;
  }

  return { classes, edges };
}

/**
 * 验证解析结果，返回错误信息列表（空数组表示无错误）
 */
function validatePlantUml(result: PlantUmlParseResult, originalCode: string): string[] {
  const errors: string[] = [];

  if (result.classes.length === 0 && result.edges.length === 0) {
    errors.push("未能解析出任何类或连线，请检查代码格式。");
    errors.push("支持的格式示例：");
    errors.push("  class Animal { }");
    errors.push("  abstract class Shape { }");
    errors.push("  interface Drawable { }");
    errors.push("  Dog --|> Animal");
    return errors;
  }

  // 检查连线中引用的类是否都已定义
  const classNames = new Set(result.classes.map((c) => c.name));
  for (const edge of result.edges) {
    if (!classNames.has(edge.from)) {
      errors.push(`连线引用了未定义的类：「${edge.from}」（在 "${edge.from} → ${edge.to}" 中）`);
    }
    if (!classNames.has(edge.to)) {
      errors.push(`连线引用了未定义的类：「${edge.to}」（在 "${edge.from} → ${edge.to}" 中）`);
    }
  }

  return errors;
}

/**
 * 根据解析结果在舞台上生成节点和连线
 */
async function generateFromPlantUml(result: PlantUmlParseResult): Promise<void> {
  const project = await prg.tabs_getCurrentProject();
  if (!project) {
    await prg.toast_error("没有打开的项目");
    return;
  }

  const camera = await project.camera;
  const camLoc = await camera.location;
  const centerX: number = await camLoc.x;
  const centerY: number = await camLoc.y;

  const borderColor = cachedBorderColor;
  const fontFamily = cachedFontFamily;

  // ── 1. 布局计算：用实际尺寸排列网格 ──────────────────────────────────────
  const COLS = Math.max(1, Math.ceil(Math.sqrt(result.classes.length)));
  const H_GAP = 80;
  const V_GAP = 60;

  // 预先计算每个节点的真实布局尺寸
  const layouts: SectionLayout[] = result.classes.map((cls) =>
    calcUmlLayout({
      className: cls.name,
      attributes: cls.attributes.join("\n"),
      methods: cls.methods.join("\n"),
      classType: cls.classType,
      borderColor,
      fontFamily,
    }),
  );

  // 每列最大宽度、每行最大高度
  const colMaxW: number[] = [];
  const rowMaxH: number[] = [];
  for (let idx = 0; idx < result.classes.length; idx++) {
    const col = idx % COLS;
    const row = Math.floor(idx / COLS);
    colMaxW[col] = Math.max(colMaxW[col] ?? 0, layouts[idx].totalW);
    rowMaxH[row] = Math.max(rowMaxH[row] ?? 0, layouts[idx].totalH);
  }

  const colStartX: number[] = [];
  let accX = 0;
  for (let c = 0; c < COLS; c++) {
    colStartX[c] = accX;
    accX += (colMaxW[c] ?? 0) + H_GAP;
  }
  const totalW = accX - H_GAP;

  const ROWS = Math.ceil(result.classes.length / COLS);
  const rowStartY: number[] = [];
  let accY = 0;
  for (let r = 0; r < ROWS; r++) {
    rowStartY[r] = accY;
    accY += (rowMaxH[r] ?? 0) + V_GAP;
  }
  const totalH = accY - V_GAP;

  const startX = centerX - totalW / 2;
  const startY = centerY - totalH / 2;

  // ── 2. 创建节点，记录 name → uuid ─────────────────────────────────────────
  const uuidMap = new Map<string, string>();
  const stageManager = await project.stageManager;

  for (let idx = 0; idx < result.classes.length; idx++) {
    const cls = result.classes[idx];
    const col = idx % COLS;
    const row = Math.floor(idx / COLS);
    const x = startX + colStartX[col];
    const y = startY + rowStartY[row];

    const data: UmlData = {
      className: cls.name,
      attributes: cls.attributes.join("\n"),
      methods: cls.methods.join("\n"),
      classType: cls.classType,
      borderColor,
      fontFamily,
    };

    // 创建实体
    const entity = await prg.entity_create("uml-class", data, { x, y });
    const uuid: string = await entity.uuid;
    uuidMap.set(cls.name, uuid);

    // 立即修正碰撞箱为实际尺寸（解决"字体扁"问题）
    const layout = layouts[idx];
    entity.collisionBox = {
      _: "CollisionBox",
      shapes: [{
        _: "Rectangle",
        location: { _: "Vector", x, y },
        size: { _: "Vector", x: layout.totalW, y: layout.totalH },
      }],
    } as any;
  }

  // ── 3. 创建连线 ───────────────────────────────────────────────────────────
  // 策略：传入带 unknown=true 的轻量对象，主线程的 updateReferences() 会
  // 自动把它替换为真实的 ConnectableEntity 实例。
  // isConnectable 只检查 fromNode.uuid 是否存在于 stage，不检查类型。

  for (const edge of result.edges) {
    const fromUuid = uuidMap.get(edge.from);
    const toUuid = uuidMap.get(edge.to);
    if (!fromUuid || !toUuid) continue;

    // 构造 unknown 占位对象（主线程 updateReferences 会替换为真实实体）
    const fromPlaceholder = { uuid: fromUuid, unknown: true } as any;
    const toPlaceholder = { uuid: toUuid, unknown: true } as any;

    // 记录连线前的边数量
    const edgesBefore: any[] = await (stageManager.getLineEdges() as any);
    const countBefore = edgesBefore ? edgesBefore.length : 0;

    // 创建连线（主线程会通过 uuid 找到真实实体并连接）
    await stageManager.connectEntity(fromPlaceholder, toPlaceholder);

    // 获取新创建的边
    const edgesAfter: any[] = await (stageManager.getLineEdges() as any);
    if (!edgesAfter || edgesAfter.length <= countBefore) continue;

    const newEdge = edgesAfter[edgesAfter.length - 1];
    if (!newEdge) continue;

    // 设置线型
    newEdge.lineType = edge.lineType;
    // 设置箭头类型
    newEdge.arrowType = edge.arrowType;

    // 设置标签
    if (edge.label) {
      await newEdge.rename(edge.label);
    }
  }

  const nodeCount = result.classes.length;
  const edgeCount = result.edges.length;
  await prg.toast_success(
    `PlantUML 导入成功：${nodeCount} 个类/接口，${edgeCount} 条连线`,
  );
}

// ── 注册 PlantUML 导入快捷键 ──────────────────────────────────────────────────

await prg.keybinds_register(
  "import-from-plantuml",
  { $lucide: "FileCode2" },
  "m u p",
  Comlink.proxy(async () => {
    const inputCode = await prg.dialog_input(
      "从 PlantUML 生成 UML 类图",
      [
        "支持的语法：",
        "  class ClassName { }",
        "  abstract class / abstract ClassName { }",
        "  interface ClassName { }",
        "  类体中：属性（无括号）/ 方法（含括号）",
        "",
        "连线类型：",
        "  A --|> B   继承（实线 + 空心三角）",
        "  A ..|> B   实现（虚线 + 空心三角）",
        "  A --> B    依赖/关联（实线 + 燕尾箭头）",
        "  A ..> B    依赖（虚线 + 燕尾箭头）",
        "  A --* B    组合（实线 + 实心菱形）",
        "  A --o B    聚合（实线 + 空心菱形）",
        "  A -- B     关联（实线）",
        "  A .. B     关联（虚线）",
        "  A --> B : label  带标签的连线",
      ].join("\n"),
      {
        defaultValue: [
          "@startuml",
          "interface Drawable {",
          "  + draw(): void",
          "}",
          "",
          "abstract class Shape {",
          "  - color: String",
          "  + getArea(): double",
          "}",
          "",
          "class Circle {",
          "  - radius: double",
          "  + getArea(): double",
          "}",
          "",
          "class Rectangle {",
          "  - width: double",
          "  - height: double",
          "  + getArea(): double",
          "}",
          "",
          "Shape ..|> Drawable",
          "Circle --|> Shape",
          "Rectangle --|> Shape",
          "@enduml",
        ].join("\n"),
        placeholder: "在此输入 PlantUML 类图代码...",
        multiline: true,
      },
    );

    if (inputCode === undefined) return; // 用户取消

    const trimmed = inputCode.trim();
    if (!trimmed) {
      await prg.toast_warning("输入内容为空");
      return;
    }

    // 解析
    let parseResult: PlantUmlParseResult;
    try {
      parseResult = parsePlantUml(trimmed);
    } catch (e: any) {
      await prg.toast_error(`解析失败：${e?.message ?? String(e)}`);
      return;
    }

    // 验证
    const errors = validatePlantUml(parseResult, trimmed);
    if (errors.length > 0) {
      const msg = errors.join("\n");
      await prg.dialog_copy("PlantUML 解析错误", msg);
      return;
    }

    // 生成
    try {
      await generateFromPlantUml(parseResult);
    } catch (e: any) {
      await prg.toast_error(`生成失败：${e?.message ?? String(e)}`);
    }
  }),
);

export {};
