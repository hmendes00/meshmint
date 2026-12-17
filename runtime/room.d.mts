/** A prepared, ordered, scrolling room. Image coordinates are top-left origin. */
export interface RoomRuntimeManifest {
  readonly format: 'meshmint.room-runtime.v1';
  readonly width: number;
  readonly height: number;
  readonly background?: `#${string}` | 'transparent';
  readonly cameraLimits?: { readonly min: readonly [number, number]; readonly max: readonly [number, number] };
  readonly layers: readonly RoomRuntimeLayer[];
}
export interface RoomRuntimeLayer {
  readonly id: string;
  readonly image: string;
  readonly width: number;
  readonly height: number;
  readonly origin: readonly [number, number];
  readonly factor: number | readonly [number, number];
  /** Full looping image sequence; overrides image when supplied. */
  readonly frames?: readonly string[];
  readonly fps?: number;
}
export interface RoomRendererOptions {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  manifest: RoomRuntimeManifest;
  /** Directory URL (with trailing slash); defaults to the document directory. */
  baseUrl?: URL | string;
  /** Optional compatible Three.js module; otherwise the SDK's pinned build is used. */
  three?: unknown;
}
export interface RoomRenderer {
  /** Draw using camera coordinates in pixels and elapsed time in seconds. */
  render(x: number, y: number, time?: number): void;
  dispose(): void;
  /** Exposed to support profiling without requiring application-owned GL calls. */
  readonly renderer: {
    getContext(): WebGL2RenderingContext;
    readonly info: { readonly render: { readonly calls: number; readonly triangles: number } };
  };
}
export declare function createRoomRenderer(options: RoomRendererOptions): Promise<RoomRenderer>;
