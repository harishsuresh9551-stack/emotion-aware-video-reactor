import { Component, useMemo, useRef, type ReactNode } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { useInView } from 'framer-motion'
import { AdditiveBlending, Color, type Group, type LineBasicMaterial } from 'three'

const colors = ['#65e3e8', '#b49bff', '#fab979', '#80a7fb', '#f57e9e', '#9ccc84', '#a99af2', '#e872c2']
const vertex = `
  uniform float tick;
  uniform float energy;
  varying float intensity;
  void main() {
    float wave = sin(6.0 * position.y + 4.0 * position.x - tick);
    float pulse = 1.0 + energy * wave * 0.045;
    vec4 center = modelViewMatrix * vec4(position * pulse, 1.0);
    intensity = 0.45 + (wave + 1.0) * 0.24;
    gl_PointSize = (9.0 + 4.0 * energy) / -center.z;
    gl_Position = projectionMatrix * center;
  }
`
const fragment = `
  uniform vec3 tint;
  varying float intensity;
  void main() {
    float radius = length(gl_PointCoord - 0.5);
    float alpha = (1.0 - smoothstep(0.08, 0.5, radius)) * intensity;
    gl_FragColor = vec4(mix(tint, vec3(0.84, 0.93, 1.0), 0.25), alpha);
  }
`

function geometry() {
  const count = 960
  const points = new Float32Array(count * 3)
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let index = 0; index < count; index++) {
    const y = 1 - 2 * (index + 0.5) / count
    const theta = golden * index
    const ring = Math.sqrt(1 - y * y)
    const radius = 0.92 + 0.045 * Math.sin(6 * y + 4 * theta)
    points.set([radius * ring * Math.cos(theta), radius * y, radius * ring * Math.sin(theta)], index * 3)
  }
  const edges: number[] = []
  for (let index = 0; index < count - 21; index += 5) {
    const a = index * 3
    const b = (index + (index % 3 === 0 ? 13 : 21)) * 3
    if (Math.hypot(points[b] - points[a], points[b + 1] - points[a + 1], points[b + 2] - points[a + 2]) > 0.31) continue
    edges.push(points[a], points[a + 1], points[a + 2], points[b], points[b + 1], points[b + 2])
  }
  return { points, edges: new Float32Array(edges) }
}

function Shell({ color, confidence, still }: { color: string; confidence: number; still: boolean }) {
  const group = useRef<Group>(null)
  const lines = useRef<LineBasicMaterial>(null)
  const { points, edges } = useMemo(geometry, [])
  const tint = useMemo(() => new Color(color), [color])
  const uniforms = useMemo(() => ({
    tick: { value: 0 }, energy: { value: 0 }, tint: { value: new Color('#a583fa') },
  }), [])

  useFrame(({ pointer }, delta) => {
    const step = still ? 1 : Math.min(1, delta * 4)
    uniforms.tint.value.lerp(tint, step)
    uniforms.energy.value += (confidence - uniforms.energy.value) * step
    lines.current?.color.lerp(tint, step)
    if (!group.current || still) return
    uniforms.tick.value += delta * (0.5 + 1.6 * uniforms.energy.value)
    group.current.rotation.y += delta * (0.19 + 0.16 * uniforms.energy.value)
    group.current.rotation.x += (0.17 + pointer.y * 0.38 - group.current.rotation.x) * 0.055
    group.current.rotation.z += (pointer.x * 0.25 - group.current.rotation.z) * 0.055
  })

  return <group ref={group} rotation={[0.16, 0.27, -0.14]}>
    <points>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[points, 3]} /></bufferGeometry>
      <shaderMaterial vertexShader={vertex} fragmentShader={fragment} uniforms={uniforms}
        transparent blending={AdditiveBlending} depthWrite={false} />
    </points>
    <lineSegments>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[edges, 3]} /></bufferGeometry>
      <lineBasicMaterial ref={lines} color={color} transparent opacity={0.21 + confidence * 0.12} depthWrite={false} />
    </lineSegments>
    <mesh rotation={[Math.PI / 2.6, 0.2, 0.15]}>
      <torusGeometry args={[1.13, 0.004, 5, 72]} />
      <meshBasicMaterial color={color} transparent opacity={0.42} />
    </mesh>
    <mesh rotation={[Math.PI / 3, 0.56, 0]}>
      <torusGeometry args={[1.21, 0.003, 5, 72]} />
      <meshBasicMaterial color="#8270d2" transparent opacity={0.28} />
    </mesh>
  </group>
}

function Fallback({ color }: { color: string }) {
  return <div className="orb-fallback" style={{ color }} />
}

class OrbBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export default function Orb({ expression, confidence, still }: { expression: number; confidence: number; still: boolean }) {
  const color = colors[expression] ?? '#a583fa'
  const container = useRef<HTMLDivElement>(null)
  const visible = useInView(container, { margin: '160px' })
  const entered = useInView(container, { margin: '160px', once: true })
  return <div className="orb-canvas" aria-hidden="true" ref={container}>
    {entered ? <OrbBoundary fallback={<Fallback color={color} />}>
      <Canvas fallback={<Fallback color={color} />} dpr={1} frameloop={still || !visible ? 'demand' : 'always'}
        camera={{ position: [0, 0, 4.0], fov: 38 }} gl={{ antialias: false, powerPreference: 'low-power', alpha: true }}>
        <Shell color={color} confidence={confidence} still={still} />
      </Canvas>
    </OrbBoundary> : <Fallback color={color} />}
  </div>
}
