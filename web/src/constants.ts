/** Tuning parameters for the Time Tower sculpture. Adjust here, not inline. */

export const PITCH_X = 120;
export const PITCH_Y = 80;

/** Tower height scales with match length (PLAN §9): a 90' match maps to
 * TOWER_HEIGHT_90, extra time / shoot-outs rise above it, clamped to keep
 * §2's "2-3x pitch width" envelope. Actual height lives in meta.towerHeight. */
export const TOWER_HEIGHT_90 = 160;
export const REFERENCE_MATCH_SECONDS = 5400;
export const TOWER_HEIGHT_MIN = 140;
export const TOWER_HEIGHT_MAX = 250;

/** Tempo -> silhouette (PLAN §9): radial modulation of tower particles by
 * the per-band density profile, +-amp around the tower axis. Floor overlays
 * (moment view, heatmap) stay undistorted. */
export const TEMPO_RADIAL_AMP = 0.18;

/** Territory -> color (PLAN §9): per-band dominant-team color weighting.
 * A particle of the dominant team brightens by up to this factor, the other
 * team dims by the same amount. */
export const TERRITORY_TINT = 0.35;

/** Permanent goal halos ("tree rings", PLAN §9): a scoring-team-colored
 * particle ring at each goal's height, always part of the finished sculpture. */
export const HALO_RADIUS = 70;
export const HALO_POINTS = 128;
export const HALO_SIZE = 2.4;
export const HALO_ALPHA = 0.5;
/** Match seconds over which a halo fades in after its goal. */
export const HALO_FADE_SECONDS = 8;

/** Base particle point size (world-scaled by perspective in the shader). */
export const PARTICLE_SIZE = 1.7;

/** Per-particle alpha; kept low because blending is additive. */
export const PARTICLE_ALPHA = 0.35;

/** Screen-space point size cap (px at DPR 1): kills the giant bokeh blobs
 * when the diving camera passes through the nebula; far views are unaffected. */
export const PARTICLE_MAX_PX = 9;

/** Same guard for every other sprite layer. Uncapped `300/-z` explodes when
 * the camera passes a sprite (z -> 0 renders as a screen-covering quad whose
 * circular discard mask breaks). Caps sit above each layer's intended
 * close-view size, so normal rendering is unaffected. */
export const EFFECT_MAX_PX = 16; // shot rays, ring pulses, goal halos
export const COMET_MAX_PX = 26;
export const MOMENT_MAX_PX = 44; // tactics-board dots stay big in dives

/** Ball spine: brighter/larger than the nebula (PLAN: 3-4x), but samples
 * overlap along the curve, so per-point size/alpha stay small to avoid
 * white-out — perceived spine brightness comes from the overlap.
 * Near-neutral gold (PLAN §8.1): keeps the spine legible without washing the
 * team hues toward white. */
export const BALL_SIZE = PARTICLE_SIZE * 1.6;
export const BALL_ALPHA = 0.2;
export const BALL_COLOR = 0xe3bd72;
/** Curve resampling: particles per world unit of ball travel. */
export const BALL_SAMPLES_PER_UNIT = 0.4;
/** Extra sampling density in the run-up to a goal, and its time window. */
export const BALL_GOAL_DENSITY_BOOST = 2.0;
export const BALL_GOAL_DENSITY_WINDOW = 45;

/* ---------------------------------------------------------------------------
 * Playback (PLAN §8): the entry experience replays the match in ~2 minutes,
 * time-warping to near-real-time around goals and shoot-out kicks.
 * ------------------------------------------------------------------------- */

/** Target real-time length of one full playthrough, in seconds. */
export const PLAYBACK_TARGET_SECONDS = 120;
/** Playback speed at the center of a goal/kick slow-mo (match s per real s). */
export const PLAYBACK_SLOWMO_SPEED = 3.5;
/** Gaussian half-width of a slow-mo well, in match seconds. */
export const PLAYBACK_SLOWMO_SIGMA = 6;
/** Shallow wells at big chances (PLAN §9): non-goal shots above this xG get
 * a gentler deceleration so goalless matches still breathe. */
export const XG_WELL_THRESHOLD = 0.25;
export const PLAYBACK_CHANCE_SPEED = 18;
/** Integration step for the time-warp lookup table, in match seconds. */
export const PLAYBACK_TABLE_STEP = 0.5;

/** Writing head: freshly revealed particles are born hot and cool to their
 * team color. The hot band spans this many REAL seconds behind the playhead
 * (converted to match seconds via the current playback speed). */
export const HOT_REAL_SECONDS = 2.5;
export const HOT_BRIGHTNESS = 1.6;
export const HOT_SIZE_BOOST = 0.9;

/** Ball comet riding the tower during playback. */
export const COMET_TRAIL_SAMPLES = 56;
export const COMET_TRAIL_REAL_SECONDS = 1.6;
export const COMET_HEAD_SIZE = 8;
export const COMET_COLOR = 0xffe2a0;

/** Shot rays: particle ray from the shot position to the goal mouth,
 * visible in a gaussian window (match seconds) around each goal. */
export const RAY_PARTICLES = 44;
export const RAY_TIME_SIGMA = 8;
export const RAY_SIZE = 3.2;
export const RAY_FLOW_SPEED = 0.9;

/** Goal ring pulse: expands at the goal's tower height, in REAL seconds. */
export const RING_DURATION_REAL = 2.4;
export const RING_MAX_RADIUS = 95;
export const RING_POINTS = 96;
export const RING_SIZE = 2.6;

/** Goal glow burst: transient multiplier on the nebula glow near goal time. */
export const BURST_TIME_SIGMA = 5;
export const BURST_STRENGTH = 1.4;

/** Cinematic auto camera. */
export const AUTOCAM_ORBIT_PERIOD = 95;
export const AUTOCAM_RADIUS = 205;
export const AUTOCAM_HEIGHT_OFFSET = 42;
export const AUTOCAM_MIN_TARGET_Y = 14;
/** Goal dive: how far above / behind the ball the camera settles. */
export const DIVE_HEIGHT = 80;
export const DIVE_BACK = 46;
/** Pose smoothing time constants (real seconds). */
export const AUTOCAM_POS_TAU = 0.9;
export const AUTOCAM_DIVE_TAU = 0.55;

/** Nebula dim while the camera dives to the floor (0 = no dim). */
export const PLAYBACK_DIVE_DIM = 0.8;

/** Moment-view tweening (PLAN §8: nearest matching + smoothing). */
export const MOMENT_MATCH_MAX_DIST = 18;
export const MOMENT_SMOOTH_TAU = 0.16;
export const MOMENT_ALPHA_TAU = 0.22;
export const MOMENT_SEGMENT_MAX_GAP = 25;

/** Nebula team-color saturation recovery (PLAN §8: additive overlap washes
 * hues to white; push saturation up before blending). */
export const NEBULA_SATURATION_BOOST = 0.14;
export const NEBULA_LIGHTNESS_SHIFT = -0.04;

/** Seconds over which particles above the cutaway time fade out. */
export const CUTAWAY_FADE_SECONDS = 12;

/** Goal glow: gaussian sigmas in seconds / pitch units, brightness multiplier. */
export const GOAL_GLOW_TIME_SIGMA = 25;
export const GOAL_GLOW_DIST_SIGMA = 18;
export const GOAL_GLOW_BRIGHTNESS = 2.2;

export const BACKGROUND_COLOR = 0x05070f;
export const PITCH_LINE_COLOR = 0x4a5d96;
/** Goal frames get their own brighter, faintly glowing treatment (PLAN §8). */
export const GOAL_FRAME_COLOR = 0xaec3f2;
export const GOAL_FRAME_OPACITY = 0.95;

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

/** Initial camera placement, as factors of the match's tower height:
 * outside the tower, looking at its midriff. */
export const CAMERA_POSITION_XZ = 150;
export const CAMERA_POSITION_Y_FRACTION = 0.85;
export const CAMERA_TARGET_Y_FRACTION = 0.45;

/** Thumbnail shot mode (?shot=1): one fixed pose for every match, framed for
 * the tallest possible tower, so gallery thumbnails compare height honestly. */
export const SHOT_CAMERA_XZ = 235;
export const SHOT_CAMERA_Y = TOWER_HEIGHT_MAX * 0.62;
export const SHOT_TARGET_Y = TOWER_HEIGHT_MAX * 0.46;

export const MAX_PIXEL_RATIO = 2;
export const MOBILE_MAX_PIXEL_RATIO = 1.5;

/** Auto-demotion: measure FPS over this window, demote below the threshold. */
export const FPS_WINDOW_MS = 3000;
export const FPS_DEMOTE_THRESHOLD = 45;
