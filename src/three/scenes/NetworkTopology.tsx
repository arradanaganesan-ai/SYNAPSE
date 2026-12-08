import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RISK_COLOR, SYNAPSE_PALETTE } from '@/design/tokens';
import { PACKET_ROUTES, TOPOLOGY_LAYOUT, type TopologyNode } from '@/three/layout';
import type { RiskLevel } from '@/types/synapse';

interface NetworkTopologyProps {
  /** Real engine prediction state. Drives accent colour and traffic tempo. */
  riskLevel: RiskLevel;
  /** Real link state. Offline halts traffic and turns the trunks to clay. */
  online: boolean;
}

type VisualState = 'nominal' | 'elevated' | 'critical' | 'offline';

function resolveState(riskLevel: RiskLevel, online: boolean): VisualState {
  if (!online || riskLevel === 'offline') return 'offline';
  if (riskLevel === 'critical') return 'critical';
  if (riskLevel === 'elevated') return 'elevated';
  return 'nominal';
}

/** Packets per second along a route — urgency rises as the link degrades. */
const TRAFFIC_SPEED: Record<VisualState, number> = {
  nominal: 0.17,
  elevated: 0.26,
  critical: 0.33,
  offline: 0,
};

const NODE_BY_ID = new Map<string, TopologyNode>(
  TOPOLOGY_LAYOUT.nodes.map((node) => [node.id, node]),
);

/** Position pairs for one class of edge, ready for a `LineSegments` buffer. */
function buildEdgePositions(primary: boolean): Float32Array {
  const coords: number[] = [];
  for (const edge of TOPOLOGY_LAYOUT.edges) {
    if (edge.kind === 'primary' !== primary) continue;
    const a = NODE_BY_ID.get(edge.from);
    const b = NODE_BY_ID.get(edge.to);
    if (!a || !b) continue;
    coords.push(a.pos[0], a.pos[1], a.pos[2], b.pos[0], b.pos[1], b.pos[2]);
  }
  return new Float32Array(coords);
}

function makeLineGeometry(coords: Float32Array): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(coords, 3));
  return geometry;
}

/* -------------------------------------------------------------------------- */
/* Edges                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Two line batches rather than one: WebGL line width is fixed at 1px, so the
 * only way to give the trunks their own weight is a separate batch. That also
 * keeps the whole graph at two draw calls.
 */
function Edges({ accent }: { accent: string }) {
  const structure = useMemo(() => makeLineGeometry(buildEdgePositions(false)), []);
  const trunks = useMemo(() => makeLineGeometry(buildEdgePositions(true)), []);

  useEffect(
    () => () => {
      structure.dispose();
      trunks.dispose();
    },
    [structure, trunks],
  );

  return (
    <group>
      {/* Structure sits one step above hairline so hub→work links still read
          against the panel — without them the leaves look detached. */}
      <lineSegments geometry={structure}>
        <lineBasicMaterial
          color={SYNAPSE_PALETTE.hairlineStrong}
          transparent
          opacity={0.9}
          depthWrite={false}
        />
      </lineSegments>
      <lineSegments geometry={trunks}>
        <lineBasicMaterial
          color={accent}
          transparent
          opacity={0.68}
          depthWrite={false}
        />
      </lineSegments>
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/* Nodes                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * One shared geometry per tier, scaled per node — 17 nodes cost three GPU
 * buffers instead of seventeen, and the size hierarchy stays authored.
 */
function Nodes({ accent }: { accent: string }) {
  const coreGeo = useMemo(() => new THREE.IcosahedronGeometry(1, 2), []);
  const hubGeo = useMemo(() => new THREE.IcosahedronGeometry(1, 1), []);
  const leafGeo = useMemo(() => new THREE.OctahedronGeometry(1, 0), []);

  useEffect(
    () => () => {
      coreGeo.dispose();
      hubGeo.dispose();
      leafGeo.dispose();
    },
    [coreGeo, hubGeo, leafGeo],
  );

  return (
    <group>
      {TOPOLOGY_LAYOUT.nodes.map((node) => {
        if (node.tier === 'core') {
          return (
            <group key={node.id} position={node.pos}>
              <mesh geometry={coreGeo} scale={node.size}>
                <meshStandardMaterial
                  color={SYNAPSE_PALETTE.graphite}
                  flatShading
                  metalness={0.62}
                  roughness={0.34}
                  emissive={accent}
                  emissiveIntensity={0.18}
                />
              </mesh>
              {/* Hairline cage: the engine reads as a housed mechanism. */}
              <mesh geometry={hubGeo} scale={node.size * 1.45}>
                <meshBasicMaterial
                  color={accent}
                  wireframe
                  transparent
                  opacity={0.16}
                  depthWrite={false}
                />
              </mesh>
            </group>
          );
        }

        if (node.tier === 'hub') {
          return (
            <mesh key={node.id} geometry={hubGeo} position={node.pos} scale={node.size}>
              <meshStandardMaterial
                color={SYNAPSE_PALETTE.graphite3}
                flatShading
                metalness={0.5}
                roughness={0.45}
                emissive={accent}
                emissiveIntensity={0.1}
              />
            </mesh>
          );
        }

        return (
          <mesh key={node.id} geometry={leafGeo} position={node.pos} scale={node.size}>
            <meshStandardMaterial
              color="#23282b"
              flatShading
              metalness={0.4}
              roughness={0.58}
              emissive={accent}
              emissiveIntensity={0.08}
            />
          </mesh>
        );
      })}
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/* Data movement                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Eight packets on authored routes — four trunk hops, four last-mile hops —
 * staggered by phase so traffic reads as a flow rather than a pulse. Mounted
 * only while the link is up, so an offline state visibly stops the work.
 */
function Packets({ accent, speed }: { accent: string; speed: number }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const routes = useMemo(
    () =>
      PACKET_ROUTES.map((route) => {
        const a = NODE_BY_ID.get(route.from)?.pos ?? [0, 0, 0];
        const b = NODE_BY_ID.get(route.to)?.pos ?? [0, 0, 0];
        return { a, b, phase: route.phase };
      }),
    [],
  );

  useFrame(({ clock }) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const t = clock.elapsedTime;
    for (let i = 0; i < routes.length; i += 1) {
      const { a, b, phase } = routes[i];
      const p = (phase + t * speed) % 1;
      dummy.position.set(
        a[0] + (b[0] - a[0]) * p,
        a[1] + (b[1] - a[1]) * p,
        a[2] + (b[2] - a[2]) * p,
      );
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, routes.length]}
      frustumCulled={false}
    >
      <sphereGeometry args={[0.055, 10, 10]} />
      <meshBasicMaterial color={accent} />
    </instancedMesh>
  );
}

/* -------------------------------------------------------------------------- */
/* Scene                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The authored topology: one core, four regional hubs, twelve work nodes,
 * nineteen links. Composition comes from `layout.ts`, which the static SVG
 * fallback projects from the same data — so the two views never disagree.
 */
export function NetworkTopology({ riskLevel, online }: NetworkTopologyProps) {
  const state = resolveState(riskLevel, online);
  const accent = RISK_COLOR[state] ?? SYNAPSE_PALETTE.mint;

  return (
    <group>
      <Edges accent={accent} />
      <Nodes accent={accent} />
      {state !== 'offline' && (
        <Packets accent={accent} speed={TRAFFIC_SPEED[state]} />
      )}
    </group>
  );
}
