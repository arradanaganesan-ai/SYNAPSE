import { Canvas } from '@react-three/fiber';
import { CameraRig } from '@/three/CameraRig';
import { NetworkTopology } from '@/three/scenes/NetworkTopology';
import type { RiskLevel } from '@/types/synapse';

export interface GraphSceneProps {
  /** Real engine prediction state — nominal / elevated / critical / offline. */
  riskLevel: RiskLevel;
  /** Real link state. `false` stops traffic and turns the trunks to clay. */
  online: boolean;
}

/**
 * The 3D shell: renderer, fog, lighting rig and camera behaviour.
 *
 * This module is the dynamic-import entry point, so everything it pulls in —
 * three, fiber, drei — lands in the `three-vendor` chunk and is only fetched
 * once `LazyThree` has opened every gate.
 *
 * The canvas is transparent and the fog colour matches the page ground, so
 * distant geometry dissolves into the panel instead of ending at a hard edge.
 */
export function GraphScene({ riskLevel, online }: GraphSceneProps) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      gl={{
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      }}
      camera={{ position: [0, 0.4, 10.4], fov: 40, near: 0.1, far: 60 }}
    >
      {/* Fog matches the panel ground so depth dissolves into it, not past it. */}
      <fogExp2 attach="fog" args={['#171a1c', 0.052]} />

      {/* Cool ambient floor so shadowed faces keep their form. */}
      <ambientLight intensity={0.42} color="#8fa3a8" />
      {/* Key: upper-left, neutral, the main modelling light. */}
      <directionalLight position={[-6, 7, 6]} intensity={2.1} color="#f4f6f5" />
      {/* Rim: behind and below, mint-tinted, to separate the graph from the ground. */}
      <directionalLight position={[7, -4, -5]} intensity={0.8} color="#b6d8ce" />
      {/* The core reads as the source the trunks run back to. */}
      <pointLight position={[0, 0, 0]} intensity={1.6} distance={5.5} decay={2} color="#b6d8ce" />

      <NetworkTopology riskLevel={riskLevel} online={online} />

      <CameraRig />
    </Canvas>
  );
}

export default GraphScene;
