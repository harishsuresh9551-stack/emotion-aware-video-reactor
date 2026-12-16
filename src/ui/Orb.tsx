import { Component, useMemo, useRef, type ReactNode } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { useInView } from 'framer-motion'
import { Color, type Group, type PointsMaterial } from 'three'

export const expressionColors = ['#65e3e8', '#b49bff', '#fab979', '#80a7fb', '#f57e9e', '#9ccc84', '#a99af2', '#e872c2']

function Shell({ color, still }: { color: string; still: boolean }) {
  const group = useRef<Group>(null)
  const material = useRef<PointsMaterial>(null)
  const coordinates = useMemo(() => {
    const count = 990
    const points = new Float32Array(count * 3)
    const golden = Math.PI * (3 - Math.sqrt(5))
    for (let index = 0; index < count; index++) {
      const y = 1 - 2 * (index + 0.5) / count
      const ring = Math.sqrt(1 - y * y)
      const theta = golden * index
      const radius = 0.87 + 0.11 * Math.cos(8 * y + 3 * theta) + 0.07 * Math.sin(index * 1.8)
      points.set([radius * ring * Math.cos(theta), radius * y, radius * ring * Math.sin(theta)], index * 3)
    }
    return points
  }, [])
  const tint = useMemo(() => new Color(color), [color])

  useFrame(({ pointer }, delta) => {
    if (material.current) material.current.color.lerp(tint, still ? 1 : Math.min(1, delta * 4))
    if (!group.current || still) return
    group.current.rotation.y += delta * 0.25
    group.current.rotation.x += (pointer.y * 0.5 - group.current.rotation.x) * 0.05
    group.current.rotation.z += (pointer.x * 0.28 - group.current.rotation.z) * 0.05
  })

  return <group ref={group} rotation={[0.16, 0.27, -0.14]}>
    <points>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[coordinates, 3]} /></bufferGeometry>
      <pointsMaterial ref={material} color={color} size={0.025} transparent opacity={0.88} depthWrite={false} />
    </points>
    <mesh rotation={[Math.PI / 2.5, 0.2, 0.12]}>
      <torusGeometry args={[1.11, 0.004, 6, 100]} />
      <meshBasicMaterial color={color} transparent opacity={0.38} />
    </mesh>
    <mesh rotation={[Math.PI / 3, 0.55, 0]}>
      <torusGeometry args={[1.19, 0.003, 6, 100]} />
      <meshBasicMaterial color="#8576d8" transparent opacity={0.26} />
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

export default function Orb({ expression, still }: { expression: number; still: boolean }) {
  const color = expressionColors[expression] ?? '#a583fa'
  const container = useRef<HTMLDivElement>(null)
  const visible = useInView(container)
  return <div className="orb-canvas" aria-hidden="true" ref={container}>
    <OrbBoundary fallback={<Fallback color={color} />}>
      <Canvas fallback={<Fallback color={color} />} dpr={1} frameloop={still || !visible ? 'demand' : 'always'}
        camera={{ position: [0, 0, 4.2], fov: 39 }} gl={{ antialias: false, powerPreference: 'low-power', alpha: true }}>
        <Shell color={color} still={still} />
      </Canvas>
    </OrbBoundary>
  </div>
}
