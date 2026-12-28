// 型の無い部品（推しカードの絵を作る所だけで使う）
declare module 'fontkit' {
  export type PathCommand = { command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath'; args: number[] };
  export type Glyph = { advanceWidth: number; path: { commands: PathCommand[]; bbox: { minX: number; minY: number; maxX: number; maxY: number } } };
  export type Font = {
    unitsPerEm: number;
    hasGlyphForCodePoint(cp: number): boolean;
    glyphForCodePoint(cp: number): Glyph;
    getVariation(settings: Record<string, number>): Font;
  };
  export function create(buf: Uint8Array): Font;
}
declare module 'clipper-lib' {
  export type IntPoint = { X: number; Y: number };
  export type Paths = IntPoint[][];
  class Clipper {
    AddPaths(p: Paths, polyType: number, closed: boolean): boolean;
    Execute(clipType: number, solution: Paths, subjFill: number, clipFill: number): boolean;
    static Area(p: IntPoint[]): number;
    static CleanPolygons(p: Paths, distance: number): Paths;
  }
  class ClipperOffset {
    constructor(miterLimit?: number, arcTolerance?: number);
    AddPaths(p: Paths, joinType: number, endType: number): void;
    Execute(solution: Paths, delta: number): void;
  }
  const lib: {
    Clipper: typeof Clipper; ClipperOffset: typeof ClipperOffset;
    ClipType: { ctIntersection: number; ctUnion: number; ctDifference: number };
    PolyType: { ptSubject: number; ptClip: number };
    PolyFillType: { pftEvenOdd: number; pftNonZero: number };
    JoinType: { jtSquare: number; jtRound: number; jtMiter: number };
    EndType: { etOpenButt: number; etClosedLine: number; etClosedPolygon: number };
  };
  export default lib;
}
