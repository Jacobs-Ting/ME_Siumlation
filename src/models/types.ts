// ME Studio core data model. All lengths in mm, angles in degrees unless noted.
// World frame: X = board length (source x), Y = board depth, Z = up. PCB bottom face at Z = 0.

export type Side = 'top' | 'bottom';
export type Vec3 = [number, number, number];
export type Face = 'top' | 'bottom' | 'front' | 'rear' | 'left' | 'right';

export interface ComponentDef {
  id: string;
  name: string;
  type: string;
  category: string;
  vendor: string;
  partNumber: string;
  icWidth: number | null;
  icHeight: number | null;
  icThickness: number | null;
  icPackage: string;
  icPinCount: number | null;
  keepOutSame: number | boolean | null;
  keepOutOpposite: number | boolean | null;
  keepOutMargin: number | null;
  powerW: number | null;
  powerMaxW: number | null;
  heatsinkHeightMm: number | null;
  heatsinkThetaSa: number | null;
  heatsinkThetaCs: number | null;
  screwSize: string | null;
  holeDiameter: number | null;
  padDiameter: number | null;
  /** free-text package spec + connector variant from STRATUM (packageSpec, connectorVariant) */
  spec?: string;
  /** board cutout corner radius (STRATUM "Cutout" components) */
  cutoutRadius?: number | null;
  /** gap between a through-board module and its board hole (mm) */
  cutoutGap?: number | null;
  /** height not given by the source (ODB++ without .comp_height): estimated from the package */
  heightEstimated?: boolean;
  /** reference designator (ODB++ / EDA source) */
  refDes?: string;
}

export interface SourcePlacement {
  id: string;
  componentId: string;
  x: number;
  y: number;
  width: number | null;
  height: number | null;
  rotation: number;
  side: Side;
}

export type PackageClass =
  | 'BGA' | 'QFN' | 'QFP' | 'SOT' | 'SOP' | 'LGA' | 'RLC'
  | 'Connector' | 'SMA' | 'Hole' | 'Custom';

export type ConnectorKind =
  | 'SMA' | 'RP-SMA' | 'USB-C' | 'USB-A' | 'Micro-USB' | 'RJ45' | 'HDMI' | 'DC-Jack' | 'D-Sub'
  | 'B2B' | 'IPEX' | 'Generic';

export interface Rect2 { minX: number; maxX: number; minY: number; maxY: number }

/** Normalized electronic part instance (one per placement). */
export interface PartInstance {
  /** values before the user's correction, when corrected */
  orig?: { height: number; bodyL: number; bodyW: number; cx: number; cy: number; rotation: number };
  /** corrected fields */
  edited?: string[];
  /** board-cutout copy generated for a through-board module: placementId of that module */
  throughOf?: string;
  placementId: string;
  componentId: string;
  def: ComponentDef;
  pkg: PackageClass;
  side: Side;
  src: SourcePlacement;
  /** center in world XY */
  cx: number;
  cy: number;
  /** unrotated body dims along local x / y */
  bodyL: number;
  bodyW: number;
  /** rotation about +Z in world (deg, CCW positive) */
  angleDeg: number;
  height: number;
  z0: number;
  z1: number;
  aabb: Rect2;
  connector: ConnectorKind | null;
  warnings: string[];
}

export interface MountingHole {
  id: string; // = placementId
  componentId: string;
  name: string;
  cx: number;
  cy: number;
  holeDiameter: number;
  padDiameter: number;
  screwSize: string;
  src: SourcePlacement;
  warnings: string[];
}

export interface SourceZone {
  id: string;
  name: string;
  kind: KeepOutKind;
  rect: Rect2; // world
  side: Side | 'both';
  zHeight: number | null; // null = not in source
}

export type KeepOutKind = 'general' | 'thermal' | 'connector' | 'antenna' | 'screw' | 'custom';

/** Board outline in world mm (origin = board bottom-left corner, Y up). Optional in the source JSON. */
export type BoardOutline =
  | { kind: 'rect' }
  | { kind: 'roundrect'; r: number }
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'polygon'; pts: [number, number][] };

export interface NormalizedBoard {
  width: number;
  height: number;
  thickness: number;
  unit: 'mm';
  /** from board.outline / board.shape (optional STRATUM extension); null = plain rectangle */
  outline?: BoardOutline | null;
  /** from productType / project.productType (optional STRATUM extension) */
  productHint?: string | null;
}

export interface NormalizedPcb {
  /** parts the user excluded from the mechanical model (kept for the corrections list) */
  excludedParts?: PartInstance[];
  board: NormalizedBoard;
  parts: PartInstance[];
  holes: MountingHole[];
  /** through-board cutouts (STRATUM components of type "Cutout"); not electronic parts */
  boardCutouts?: PartInstance[];
  zones: SourceZone[];
  unplacedComponentIds: string[];
  warnings: string[];
  errors: string[];
}

export interface ImportedSource {
  fileName: string;
  importedAt: string;
  /** Deep-frozen copy of the original JSON. Never mutated. */
  raw: unknown;
  projectName: string;
  sourceVersion: number | null;
}

export interface CoordinateConvention {
  /** where (0,0) of the source lies on the board, as seen from the top */
  originCorner: 'top-left' | 'bottom-left';
  /** what placement.x/y refers to */
  /** 'bbox-corner' = top-left of the ROTATED footprint's bounding box (STRATUM); 'corner' = top-left of the unrotated box */
  anchor: 'bbox-corner' | 'corner' | 'center';
  /** visual rotation direction as seen from top */
  rotationDir: 'cw' | 'ccw';
  /** rotation pivot */
  rotationPivot: 'center' | 'anchor';
  /** unrotated body size source */
  sizeSource: 'component' | 'placement';
  /** bottom-side coordinate convention */
  bottomMirror: 'none' | 'mirror-x';
  /** user confirmed against the original tool */
  confirmed: boolean;
}

export interface PcbAssemblyConfig {
  id: string;
  name: string;
  sourceIndex: number;
  position: Vec3;
  rotation: Vec3; // reserved for multi-PCB (not applied in v1 UI)
  orientation: 'horizontal' | 'vertical';
  boardColor: string;
  visible: boolean;
  /** main board or a sub-board (e.g. phone USB 小板) */
  role?: 'main' | 'sub';
  /** sub-board placed automatically by the product template */
  autoPlace?: boolean;
}

export interface EnclosureParams {
  mode: 'auto' | 'manual';
  wall: number;
  upperT: number;
  lowerT: number;
  clearLeft: number;
  clearRight: number;
  clearFront: number;
  clearRear: number;
  clearTop: number;
  clearBottom: number;
  cornerRadius: number;
  assemblyGap: number;
  /** split plane height relative to PCB bottom face (world Z) */
  splitZ: number;
  lipEnabled: boolean;
  lipHeight: number;
  manualL: number;
  manualW: number;
  manualH: number;
  /** 外殼材質類別：金屬／塑膠／透明壓克力 */
  materialCategory: MaterialCategory;
  material: string;
  /** user colour override for metal / plastic ('' = material default) */
  color: string;
  /** brushed (hairline) finish — metal only, visual */
  hairline: boolean;
  hairlineDir: 'h' | 'v';
  hairlineStrength: number;
  visible: { upper: boolean; lower: boolean };
}

export type MaterialCategory = 'metal' | 'plastic' | 'acrylic';

export type ScrewSize = 'M1.6' | 'M2' | 'M2.5' | 'M3' | 'M4';
export type FixingMethod = 'self-tapping' | 'machine' | 'heat-set' | 'nut' | 'through';

export interface Standoff {
  id: string;
  name: string;
  holeId: string | null; // null = user-added
  x: number;
  y: number;
  heightMode: 'auto' | 'manual';
  height: number;
  od: number;
  holeD: number | null; // null = from screw library
  screw: ScrewSize;
  fixing: FixingMethod;
  engagement: number;
  ribs: boolean;
  ribCount: number;
  ribThickness: number;
  ribLength: number;
  locked: boolean;
}

export interface ScrewBoss {
  id: string;
  name: string;
  x: number;
  y: number;
  od: number;
  screw: ScrewSize;
  fixing: FixingMethod;
  locked: boolean;
}

export type CutoutShape = 'circle' | 'rect' | 'roundrect' | 'slot' | 'dshape' | 'custom';

export interface Cutout {
  id: string;
  name: string;
  face: Face;
  /** center in face coordinates: front/rear (X,Z), left/right (Y,Z), top/bottom (X,Y) */
  cu: number;
  cv: number;
  shape: CutoutShape;
  width: number;
  height: number;
  diameter: number;
  rotation: number;
  cornerRadius: number;
  tolerance: number;
  /** 0 = auto (through wall) */
  depth: number;
  customPoints: [number, number][];
  status: 'draft' | 'confirmed';
  linkedPlacementId: string | null;
  note: string;
  locked: boolean;
}

export type PanelFeatureKind = 'led' | 'button-round' | 'button-square' | 'rocker';

/** Status LED / switch button mounted on an enclosure face. The opening is a real CSG cut. */
export interface PanelFeature {
  id: string;
  name: string;
  kind: PanelFeatureKind;
  face: Face;
  cu: number;
  cv: number;
  rotation: number;
  /** diameter (round) or width (square / rocker) */
  size: number;
  /** height for square / rocker */
  height: number;
  /** opening clearance per side */
  clearance: number;
  /** how far the cap / lens sticks out of the face */
  protrusion: number;
  /** body depth behind the panel (switch body / light pipe), checked for interference */
  depth: number;
  color: string;
  lit: boolean;
  label: string;
  /** placementId of the switch this key / crown presses (not an interference) */
  actuates?: string;
  locked: boolean;
}

export type ProductType = 'box' | 'phone' | 'watch' | 'tws-bud' | 'tws-case';
export type SideFace4 = 'front' | 'rear' | 'left' | 'right';

export interface PhoneParams {
  /** display diagonal (inch) and aspect (long / short) */
  /** true: body fits PCB + battery and the display fills the glass; false: body sized from displayInch / aspect */
  displayAuto: boolean;
  displayInch: number;
  aspect: number;
  /** glass margin around the active area, each side */
  bezel: number;
  /** display module (panel + touch) thickness under the cover glass */
  displayModuleT: number;
  frameMaterial: 'aluminum' | 'plastic';
  /** back cover: glass (default), metal (same as the frame) or plastic; color '' = default for that material */
  back: { material: 'glass' | 'metal' | 'plastic'; color: string };
  battery: { enabled: boolean; auto: boolean; l: number; w: number; h: number; place: 'auto' | 'end' | 'side' };
  features: { antennaBreaks: boolean; cameraBump: boolean; frontCamera: boolean; sideKeys: boolean; bottomPorts: boolean; simTray: boolean; pogoExposed: boolean; receiverGrille: boolean };
  /** earpiece (聽筒) mesh holes in the cover glass */
  grille: { holeD: number; pitch: number; count: number };
  breakWidth: number;
  /** auto breaks: distance from each antenna feed to the breaks on both sides */
  breakOffset: number;
  bumpH: number;
  bumpMargin: number;
  /** placementId → which way the camera looks */
  cameraFacing: Record<string, 'front' | 'rear' | 'none'>;
  /** placementIds used as antenna feed contacts (spring fingers / pogo) */
  antennaContacts: string[];
  /** pogo placementIds exposed through the back cover */
  exposedPogo: string[];
  breaks: { id: string; face: SideFace4; u: number; width: number; auto: boolean }[];
}

export interface WatchParams {
  shape: 'round' | 'square';
  /** display window diameter / size; 0 = auto */
  displaySize: number;
  displayModuleT: number;
  lugs: boolean;
  lugWidth: number;
  sensorWindow: boolean;
  sensorD: number;
  /** placementId of the PPG / HR sensor (null = case centre) */
  sensorPart: string | null;
  crown: boolean;
  bezelDrop: number;
}

export interface TwsParams {
  nozzle: boolean;
  nozzleD: number;
  nozzleL: number;
  nozzleTilt: number;
  /** case: lid split position as fraction of height */
  lidRatio: number;
  hinge: boolean;
}

export interface ProductState {
  type: ProductType;
  /** user has answered the detection dialog for this project */
  confirmed: boolean;
  detected: { type: ProductType; confidence: number } | null;
  phone: PhoneParams;
  watch: WatchParams;
  tws: TwsParams;
}

export type AntennaPlug = 'sma' | 'rp-sma';

/** Foldable dipole (rubber-duck) antenna screwed onto a threaded RF connector. Optional vendor part: visual + DRC only. */
export interface Antenna {
  id: string;
  name: string;
  /** placementId of the SMA / RP-SMA part it is screwed onto */
  placementId: string;
  preset: string;
  plug: AntennaPlug;
  /** thread engagement on the barrel */
  engage: number;
  nutD: number;
  nutL: number;
  /** nut start → hinge centre */
  hingeOffset: number;
  hingeD: number;
  bodyLength: number;
  bodyD: number;
  tipD: number;
  /** 0 = straight out along the connector axis, 90 = folded */
  angle: number;
  /** fold direction around the connector axis: 0 = up, 90 / 270 = sideways, 180 = down */
  swivel: number;
  color: string;
  showSweep: boolean;
  locked: boolean;
}

export type TextMode = 'engrave' | 'emboss' | 'print';
export type TextFont = 'sans' | 'serif' | 'mono';

/** Text / logo on an enclosure face. engrave & emboss are real CSG; print is a surface decal. */
export interface EnclosureText {
  id: string;
  name: string;
  text: string;
  face: Face;
  cu: number;
  cv: number;
  rotation: number;
  /** font size (em) in mm */
  size: number;
  font: TextFont;
  bold: boolean;
  mode: TextMode;
  /** engrave depth / emboss height */
  depth: number;
  color: string;
  locked: boolean;
}

export type VentPattern = 'circle' | 'slot' | 'hex' | 'square';

export interface Vent {
  id: string;
  name: string;
  face: Face;
  cu: number;
  cv: number;
  pattern: VentPattern;
  holeSize: number;
  slotLength: number;
  pitch: number;
  rows: number;
  cols: number;
  rotation: number;
  edgeMargin: number;
  locked: boolean;
}

export interface Heatsink {
  id: string;
  name: string;
  placementId: string;
  enabled: boolean;
  length: number;
  width: number;
  totalHeight: number;
  baseThickness: number;
  finThickness: number;
  finCount: number;
  finDirection: 'x' | 'y';
  timThickness: number;
  material: string;
  locked: boolean;
}

export type ThermalPadType = 'ic-enclosure' | 'ic-heatsink' | 'gap-filler' | 'metal-block';

export interface ThermalPad {
  id: string;
  name: string;
  placementId: string;
  type: ThermalPadType;
  thickness: number; // uncompressed
  compression: number; // 0..0.8
  locked: boolean;
}

export interface Material {
  name: string;
  density: number; // g/cm^3
  color: string;
  metalness: number;
  roughness: number;
  transparency: number;
  thermalConductivity: number; // W/mK
}

export interface CustomKeepOut {
  id: string;
  name: string;
  kind: KeepOutKind;
  rect: Rect2;
  z0: number;
  z1: number;
  locked: boolean;
}

export interface KeepOutSettings {
  showComponentKeepOuts: boolean;
  /** tentative Z height above a part for planar-only keep-outs (flagged as tentative) */
  tentativeZ: number;
  custom: CustomKeepOut[];
}

export interface CollisionRules {
  minComponentToStandoff: number;
  minComponentToMech: number;
  minStandoffWall: number;
  minPrintableWall: number;
  cutoutCoverTolerance: number;
  checkSameSideComponentOverlap: boolean;
}

export interface ViewSettings {
  theme: 'dark' | 'light';
  displayMode: DisplayMode;
  thermalMode: 'nominal' | 'peak';
  explode: number;
  sectionAxis: 'none' | 'x' | 'y' | 'z';
  sectionPos: number;
  showGrid: boolean;
  showAxes: boolean;
  showBBox: boolean;
  showKeepOuts: boolean;
  /** phone: highlight antenna segments of the mid-frame (gold + ANT labels) */
  showAntennaSegments: boolean;
  camera: 'perspective' | 'orthographic';
}

export type DisplayMode =
  | 'solid' | 'wireframe' | 'transparent' | 'pcb-only' | 'enclosure-only' | 'thermal' | 'collision';

/** User correction of one imported part (source stays untouched). Rotation is in the source convention (clockwise). */
export interface PartOverride {
  height?: number; bodyL?: number; bodyW?: number; dx?: number; dy?: number; rotation?: number;
  excluded?: boolean; note?: string; at?: string;
}

export interface Overrides {
  aliases: Record<string, string>;
  /** per-placement corrections (keyed by placement id, sub-board ids prefixed) */
  parts: Record<string, PartOverride>;
  hidden: string[];
  unlocked: string[]; // electronic parts explicitly unlocked (still never moved automatically)
}

export interface MEProjectState {
  schemaVersion: 1;
  project: { name: string; createdAt: string; modifiedAt: string; notes: string };
  sources: ImportedSource[];
  coordinateConvention: CoordinateConvention;
  pcbAssemblies: PcbAssemblyConfig[];
  enclosure: EnclosureParams;
  standoffs: Standoff[];
  screwBosses: ScrewBoss[];
  cutouts: Cutout[];
  ventilation: Vent[];
  panelFeatures: PanelFeature[];
  texts: EnclosureText[];
  antennas: Antenna[];
  product: ProductState;
  /** per-connector mating settings (threaded barrel through the wall); keyed by placementId */
  connectorMating: Record<string, { face: 'auto' | 'front' | 'rear' | 'left' | 'right'; diameter: number; protrusion: number; axisZ: number | null }>;
  heatsinks: Heatsink[];
  thermalPads: ThermalPad[];
  materials: Record<string, Material>;
  keepOutZones: KeepOutSettings;
  viewSettings: ViewSettings;
  collisionRules: CollisionRules;
  overrides: Overrides;
  /** ids of placements whose auto-cutouts the user dismissed */
  dismissedSuggestions: string[];
}
