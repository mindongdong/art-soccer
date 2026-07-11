/** Tuning parameters for the Time Tower sculpture. Adjust here, not inline. */

export const PITCH_X = 120;
export const PITCH_Y = 80;

/** Tower height in world units (PLAN: ~2-3x pitch width of 80). */
export const TOWER_HEIGHT = 200;

/** Base particle point size (world-scaled by perspective in the shader). */
export const PARTICLE_SIZE = 1.7;

/** Per-particle alpha; kept low because blending is additive. */
export const PARTICLE_ALPHA = 0.35;

/** Ball spine: brighter/larger than the nebula (PLAN: 3-4x), but samples
 * overlap along the curve, so per-point size/alpha stay small to avoid
 * white-out — perceived spine brightness comes from the overlap. */
export const BALL_SIZE = PARTICLE_SIZE * 1.6;
export const BALL_ALPHA = 0.22;
export const BALL_COLOR = 0xfff4e0;
/** Curve resampling: particles per world unit of ball travel. */
export const BALL_SAMPLES_PER_UNIT = 0.4;
/** Extra sampling density in the run-up to a goal, and its time window. */
export const BALL_GOAL_DENSITY_BOOST = 2.0;
export const BALL_GOAL_DENSITY_WINDOW = 45;

/** First-visit growth animation length (PLAN: 10-15s, bottom to top). */
export const GROWTH_DURATION_MS = 12000;

/** Seconds over which particles above the cutaway time fade out. */
export const CUTAWAY_FADE_SECONDS = 12;

/** Goal glow: gaussian sigmas in seconds / pitch units, brightness multiplier. */
export const GOAL_GLOW_TIME_SIGMA = 25;
export const GOAL_GLOW_DIST_SIGMA = 18;
export const GOAL_GLOW_BRIGHTNESS = 2.2;

export const BACKGROUND_COLOR = 0x05070f;
export const PITCH_LINE_COLOR = 0x35446b;

/** Goal crossbar height in pitch units (8ft ≈ 2.67yd). */
export const GOAL_HEIGHT = 2.67;
export const PERIOD_SLICE_OPACITY = 0.14;

/** Floor occupancy heatmap. */
export const HEATMAP_INTENSITY = 0.5;
export const HEATMAP_GAMMA = 0.55;
export const HEATMAP_MIN_DELTA_SECONDS = 2;

/** Nebula alpha multiplier while scrubbing (floor overlays stand out). */
export const SCRUB_DIM_FACTOR = 0.35;

/** Scrub moment view (tactics-board projection on the floor). */
export const MOMENT_DOT_SIZE = 6.5;
export const MOMENT_ALPHA = 0.95;
export const MOMENT_BALL_COLOR = 0xffffff;
/** Max distance (seconds) between scrub time and the frame/ball sample. */
export const MOMENT_WINDOW_SECONDS = 20;

export const CAMERA_FOV = 55;
export const CAMERA_NEAR = 0.1;
export const CAMERA_FAR = 2000;

/** Initial camera placement: outside the tower, looking at its midriff. */
export const CAMERA_POSITION: [number, number, number] = [150, 170, 150];
export const CAMERA_TARGET: [number, number, number] = [0, TOWER_HEIGHT * 0.45, 0];

export const MAX_PIXEL_RATIO = 2;
export const MOBILE_MAX_PIXEL_RATIO = 1.5;

/** Auto-demotion: measure FPS over this window, demote below the threshold. */
export const FPS_WINDOW_MS = 3000;
export const FPS_DEMOTE_THRESHOLD = 45;
