import * as THREE from 'three';
import type { MatchMeta } from './loader';
import {
  GOAL_FRAME_COLOR,
  GOAL_FRAME_OPACITY,
  GOAL_HEIGHT,
  PERIOD_SLICE_OPACITY,
  PITCH_LINE_COLOR,
  PITCH_X,
  PITCH_Y,
  TOWER_HEIGHT,
} from './constants';

const HALF_X = PITCH_X / 2;
const HALF_Y = PITCH_Y / 2;
const CENTER_CIRCLE_RADIUS = 10;
const CIRCLE_SEGMENTS = 48;

/** StatsBomb pitch dimensions (120x80 grid, both boxes mirrored). */
const PENALTY_DEPTH = 18;
const PENALTY_Y0 = 18;
const PENALTY_Y1 = 62;
const SIX_YARD_DEPTH = 6;
const SIX_YARD_Y0 = 30;
const SIX_YARD_Y1 = 50;
const PENALTY_SPOT_X = 12;
const GOAL_Y0 = 36;
const GOAL_Y1 = 44;
const SPOT_SIZE = 0.8;

/** Segment collector in pitch coords (x: 0-120, y: 0-80), floor at h=0. */
class SegmentBuilder {
  readonly points: number[] = [];

  line(x1: number, y1: number, x2: number, y2: number, h1 = 0, h2 = 0): void {
    this.points.push(x1 - HALF_X, h1, y1 - HALF_Y, x2 - HALF_X, h2, y2 - HALF_Y);
  }

  rect(x0: number, y0: number, x1: number, y1: number): void {
    this.line(x0, y0, x1, y0);
    this.line(x1, y0, x1, y1);
    this.line(x1, y1, x0, y1);
    this.line(x0, y1, x0, y0);
  }

  arc(cx: number, cy: number, radius: number, a0: number, a1: number): void {
    for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
      const t1 = a0 + ((a1 - a0) * i) / CIRCLE_SEGMENTS;
      const t2 = a0 + ((a1 - a0) * (i + 1)) / CIRCLE_SEGMENTS;
      this.line(
        cx + Math.cos(t1) * radius,
        cy + Math.sin(t1) * radius,
        cx + Math.cos(t2) * radius,
        cy + Math.sin(t2) * radius,
      );
    }
  }

  spot(x: number, y: number): void {
    this.line(x - SPOT_SIZE, y, x + SPOT_SIZE, y);
    this.line(x, y - SPOT_SIZE, x, y + SPOT_SIZE);
  }

  /** Goal frame: two posts + crossbar standing on the goal line. */
  goal(x: number): void {
    this.line(x, GOAL_Y0, x, GOAL_Y0, 0, GOAL_HEIGHT);
    this.line(x, GOAL_Y1, x, GOAL_Y1, 0, GOAL_HEIGHT);
    this.line(x, GOAL_Y0, x, GOAL_Y1, GOAL_HEIGHT, GOAL_HEIGHT);
  }
}

function toLineSegments(
  points: number[],
  opacity: number,
  color: number = PITCH_LINE_COLOR,
): THREE.LineSegments {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const material = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
  });
  return new THREE.LineSegments(geometry, material);
}

/** Full pitch markings: boxes, spots, arcs, goal frames (StatsBomb 120x80).
 * Goal frames are split out with a brighter treatment (PLAN §8) so the two
 * "anchors of the match" read at a glance. */
export function createPitchOutline(): THREE.Group {
  const b = new SegmentBuilder();

  b.rect(0, 0, PITCH_X, PITCH_Y);
  b.line(PITCH_X / 2, 0, PITCH_X / 2, PITCH_Y);
  b.arc(PITCH_X / 2, PITCH_Y / 2, CENTER_CIRCLE_RADIUS, 0, Math.PI * 2);
  b.spot(PITCH_X / 2, PITCH_Y / 2);

  // Penalty boxes, six-yard boxes, spots, arcs — left then right (mirrored).
  b.rect(0, PENALTY_Y0, PENALTY_DEPTH, PENALTY_Y1);
  b.rect(PITCH_X - PENALTY_DEPTH, PENALTY_Y0, PITCH_X, PENALTY_Y1);
  b.rect(0, SIX_YARD_Y0, SIX_YARD_DEPTH, SIX_YARD_Y1);
  b.rect(PITCH_X - SIX_YARD_DEPTH, SIX_YARD_Y0, PITCH_X, SIX_YARD_Y1);
  b.spot(PENALTY_SPOT_X, PITCH_Y / 2);
  b.spot(PITCH_X - PENALTY_SPOT_X, PITCH_Y / 2);
  // Arc = 10-unit circle around the spot, outside the box (|cos| > 0.6).
  const arcAngle = Math.acos((PENALTY_DEPTH - PENALTY_SPOT_X) / CENTER_CIRCLE_RADIUS);
  b.arc(PENALTY_SPOT_X, PITCH_Y / 2, CENTER_CIRCLE_RADIUS, -arcAngle, arcAngle);
  b.arc(PITCH_X - PENALTY_SPOT_X, PITCH_Y / 2, CENTER_CIRCLE_RADIUS,
        Math.PI - arcAngle, Math.PI + arcAngle);

  const goals = new SegmentBuilder();
  goals.goal(0);
  goals.goal(PITCH_X);

  const group = new THREE.Group();
  group.add(toLineSegments(b.points, 0.9));
  group.add(toLineSegments(goals.points, GOAL_FRAME_OPACITY, GOAL_FRAME_COLOR));
  return group;
}

/** Faint pitch-outline rings at each period boundary height. */
export function createPeriodSlices(meta: MatchMeta): THREE.LineSegments {
  const b = new SegmentBuilder();
  for (const period of meta.periods.slice(1)) {
    const h = (period.t0 / meta.duration) * TOWER_HEIGHT;
    b.line(0, 0, PITCH_X, 0, h, h);
    b.line(PITCH_X, 0, PITCH_X, PITCH_Y, h, h);
    b.line(PITCH_X, PITCH_Y, 0, PITCH_Y, h, h);
    b.line(0, PITCH_Y, 0, 0, h, h);
  }
  return toLineSegments(b.points, PERIOD_SLICE_OPACITY);
}
