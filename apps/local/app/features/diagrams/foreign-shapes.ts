import {
  loadSnapshot,
  toRichText,
  type Editor,
  type SerializedSchema,
  type TLBinding,
  type TLContent,
  type TLGeoShape,
  type TLGeoShapeProps,
  type TLRecord,
  type TLShape,
  type TLStoreSnapshot,
} from "tldraw";

const GEO_SEQUENCE = "com.tldraw.shape.geo";
const LABEL_PROPS = ["seenTitle", "title", "text"];
const FALLBACK_SIZE = { w: 200, h: 100 };

export interface ForeignShapeRules {
  isKnown(type: string): boolean;
  geoVersion: number | undefined;
  geoDefaults: TLGeoShapeProps;
}

const geoVersionOf = (schema: SerializedSchema) =>
  schema.schemaVersion === 2 ? schema.sequences[GEO_SEQUENCE] : undefined;

export function foreignShapeRules(editor: Editor): ForeignShapeRules {
  return {
    isKnown: (type) => Object.hasOwn(editor.shapeUtils, type),
    geoVersion: geoVersionOf(editor.store.schema.serialize()),
    geoDefaults: editor.getShapeUtil("geo").getDefaultProps(),
  };
}

const stringProp = (props: object, key: string) => {
  const value: unknown = Reflect.get(props, key);
  return typeof value === "string" ? value : undefined;
};

const sizeProp = (props: object, key: "w" | "h") => {
  const value: unknown = Reflect.get(props, key);
  return typeof value === "number" && value > 0 ? value : FALLBACK_SIZE[key];
};

const asLabelledBox = (
  shape: TLShape,
  rules: ForeignShapeRules
): TLGeoShape => {
  const label =
    LABEL_PROPS.map((key) => stringProp(shape.props, key)).find(
      (value) => value !== undefined
    ) ?? "";
  return {
    id: shape.id,
    typeName: "shape",
    type: "geo",
    x: shape.x,
    y: shape.y,
    rotation: shape.rotation,
    index: shape.index,
    parentId: shape.parentId,
    isLocked: shape.isLocked,
    opacity: shape.opacity,
    meta: shape.meta,
    props: {
      ...rules.geoDefaults,
      geo: "rectangle",
      w: sizeProp(shape.props, "w"),
      h: sizeProp(shape.props, "h"),
      richText: toRichText(label),
    },
  };
};

function replaceForeign(
  shapes: readonly TLShape[],
  bindings: readonly TLBinding[],
  schema: SerializedSchema,
  rules: ForeignShapeRules
) {
  const foreign = shapes.filter((shape) => !rules.isKnown(shape.type));
  if (foreign.length === 0) return null;
  const canBox =
    rules.geoVersion !== undefined && geoVersionOf(schema) === rules.geoVersion;
  if (canBox) {
    return {
      shapes: shapes.map((shape) =>
        rules.isKnown(shape.type) ? shape : asLabelledBox(shape, rules)
      ),
      bindings: [...bindings],
      dropped: new Set<string>(),
    };
  }
  const dropped = new Set<string>(foreign.map((shape) => shape.id));
  for (let grew = true; grew;) {
    grew = false;
    for (const shape of shapes) {
      if (dropped.has(shape.id) || !dropped.has(shape.parentId)) continue;
      dropped.add(shape.id);
      grew = true;
    }
  }
  return {
    shapes: shapes.filter((shape) => !dropped.has(shape.id)),
    bindings: bindings.filter(
      (b) => !dropped.has(b.fromId) && !dropped.has(b.toId)
    ),
    dropped,
  };
}

export function contentWithoutForeignShapes(
  content: TLContent,
  rules: ForeignShapeRules
): TLContent {
  const replaced = replaceForeign(
    content.shapes,
    content.bindings ?? [],
    content.schema,
    rules
  );
  if (!replaced) return content;
  return {
    ...content,
    shapes: replaced.shapes,
    bindings: replaced.bindings,
    rootShapeIds: content.rootShapeIds.filter(
      (id) => !replaced.dropped.has(id)
    ),
  };
}

const isShape = (record: TLRecord): record is TLShape =>
  record.typeName === "shape";
const isBinding = (record: TLRecord): record is TLBinding =>
  record.typeName === "binding";

export function documentWithoutForeignShapes(
  document: TLStoreSnapshot,
  rules: ForeignShapeRules
): TLStoreSnapshot {
  const records = Object.values(document.store);
  const replaced = replaceForeign(
    records.filter(isShape),
    records.filter(isBinding),
    document.schema,
    rules
  );
  if (!replaced) return document;
  const others = records.filter(
    (record) => !isShape(record) && !isBinding(record)
  );
  return {
    ...document,
    store: Object.fromEntries(
      [...others, ...replaced.shapes, ...replaced.bindings].map((record) => [
        record.id,
        record,
      ])
    ),
  };
}

export function loadDiagramDocument(editor: Editor, document: TLStoreSnapshot) {
  loadSnapshot(editor.store, {
    document: documentWithoutForeignShapes(document, foreignShapeRules(editor)),
  });
}
