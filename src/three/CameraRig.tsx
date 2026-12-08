import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

// Tight enough that the authored graph fills the frame rather than floating in
// it, but outside the layout's outermost node (r≈4.9) so nothing clips.
const RADIUS = 9.2;
const TARGET = new THREE.Vector3(0, -0.15, 0);

/** Elevation bounds in radians — keeps the authored horizontal reading. */
const MIN_ELEVATION = -0.06;
const MAX_ELEVATION = 0.34;

/**
 * Autonomous movement is a bounded sway, not a full orbit. A continuous
 * rotation would eventually collapse the asymmetric left-to-right spread into
 * a depth-on view and read as a rotating-globe template; ±9° of azimuth over
 * ~55s keeps the composition authored while the scene still breathes.
 */
const BASE_ELEVATION = 0.045;
const SWAY_AZIMUTH = 0.16;
const SWAY_ELEVATION = 0.03;
const SWAY_RATE = 0.114;

const DRAG_AZIMUTH = 0.005;
const DRAG_ELEVATION = 0.004;
const DAMPING = 8;

interface RigState {
  /** Damped values actually applied to the camera. */
  azimuth: number;
  elevation: number;
  /** User-authored offset from the default view, accumulated by dragging. */
  userAzimuth: number;
  userElevation: number;
  dragging: boolean;
  lastX: number;
  lastY: number;
}

/**
 * Hand-rolled camera control.
 *
 * Replaces drei's `OrbitControls` to keep the deferred 3D chunk inside its
 * size budget, and because the behaviour needed here is narrow: a slow bounded
 * sway, damped user drag, and no zoom or pan at all.
 *
 * Pointer handling is mouse-only so a touch user scrolling the page over the
 * hero is never captured by the canvas; `touch-action: pan-y` reinforces that.
 */
export function CameraRig() {
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);

  const target = useMemo(() => TARGET.clone(), []);
  const state = useRef<RigState>({
    azimuth: 0,
    elevation: BASE_ELEVATION,
    userAzimuth: 0,
    userElevation: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  useEffect(() => {
    const el = gl.domElement;
    // Allow vertical page scrolling over the canvas; horizontal drag is ours.
    el.style.touchAction = 'pan-y';

    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const s = state.current;
      s.dragging = true;
      s.lastX = event.clientX;
      s.lastY = event.clientY;
      el.setPointerCapture(event.pointerId);
    };

    const onMove = (event: PointerEvent) => {
      const s = state.current;
      if (!s.dragging) return;
      const dx = event.clientX - s.lastX;
      const dy = event.clientY - s.lastY;
      s.lastX = event.clientX;
      s.lastY = event.clientY;
      // Drag accumulates a personal offset from the default view; the sway is
      // re-applied on top of it every frame, so inspecting never fights it.
      s.userAzimuth -= dx * DRAG_AZIMUTH;
      s.userElevation += dy * DRAG_ELEVATION;
    };

    const onUp = (event: PointerEvent) => {
      state.current.dragging = false;
      if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);

    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.style.touchAction = '';
    };
  }, [gl]);

  useFrame((frame, delta) => {
    const s = state.current;
    const step = Math.min(delta, 0.05);
    const t = frame.clock.elapsedTime;

    // Slow, controlled movement: a bounded sway layered over whatever view the
    // user has dragged to. It never leaves the authored reading, so the
    // left-to-right spread of the graph stays legible at every moment.
    const desiredAzimuth = s.userAzimuth + SWAY_AZIMUTH * Math.sin(t * SWAY_RATE);
    const desiredElevation = THREE.MathUtils.clamp(
      s.userElevation + BASE_ELEVATION + SWAY_ELEVATION * Math.sin(t * SWAY_RATE * 0.73),
      MIN_ELEVATION,
      MAX_ELEVATION,
    );

    const alpha = 1 - Math.exp(-DAMPING * step);
    s.azimuth += (desiredAzimuth - s.azimuth) * alpha;
    s.elevation += (desiredElevation - s.elevation) * alpha;

    const cosE = Math.cos(s.elevation);
    camera.position.set(
      target.x + RADIUS * cosE * Math.sin(s.azimuth),
      target.y + RADIUS * Math.sin(s.elevation),
      target.z + RADIUS * cosE * Math.cos(s.azimuth),
    );
    camera.lookAt(target);
  });

  return null;
}
