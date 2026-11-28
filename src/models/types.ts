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
  | 'B2B' | 'Generic';

export interface Rect2 { minX: number; maxX: number; minY: number; maxY: number }

/** Normalized electronic part instance (one per placement). */
export interface PartInstance {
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

export interface NormalizedBoard {
  width: number;
  height: number;
  thickness: number;
  unit: 'mm';
}

export interface NormalizedPcb {
  board: NormalizedBoard;
  parts: PartInstance[];
  holes: MountingHole[];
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
  locked: boolean;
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
  camera: 'perspective' | 'orthographic';
}

export type DisplayMode =
  | 'solid' | 'wireframe' | 'transparent' | 'pcb-only' | 'enclosure-only' | 'thermal' | 'collision';

export interface Overrides {
  aliases: Record<string, string>;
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
