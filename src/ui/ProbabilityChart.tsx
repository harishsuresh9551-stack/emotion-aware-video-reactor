import { Bar, BarChart, Cell, ResponsiveContainer, XAxis, YAxis } from 'recharts'

type BarValue = { name: string; probability: number; fill: string }

export default function ProbabilityChart({ data }: { data: BarValue[] }) {
  return <div className="probability-chart" aria-hidden="true">
    <ResponsiveContainer width="100%" height="100%">
      <BarChart layout="vertical" data={data} margin={{ top: 0, right: 0, bottom: 0, left: 0 }} accessibilityLayer={false}>
        <XAxis type="number" domain={[0, 1]} hide />
        <YAxis type="category" dataKey="name" hide />
        <Bar dataKey="probability" isAnimationActive={false} radius={8} barSize={4}>
          {data.map((entry) => <Cell key={entry.name} fill={entry.fill} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  </div>
}
