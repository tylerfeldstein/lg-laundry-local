// Where the Wi-Fi button is: its symbol is in small print below a button with another job.
const Wifi = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`} strokeWidth="2.500" strokeLinecap="round">
    <path d="M-9-4a13 13 0 0 1 18 0M-5 .5a7 7 0 0 1 10 0" />
    <path d="M0 5v.1" strokeWidth="4" />
  </g>
)

export const Panel = () => (
  <svg
    viewBox="0 0 420 172"
    role="img"
    aria-label="A machine’s panel. The Wi-Fi symbol is in small print below one of the buttons. Hold that button for 3 seconds, until the same symbol on the display blinks."
    className="mx-auto block w-full max-w-picture"
  >
    <rect x=".5" y=".5" width="419" height="117" rx="10" className="fill-panel stroke-edge" />
    <circle cx="58" cy="59" r="37" className="fill-dark" />
    <circle cx="58" cy="59" r="29" className="fill-metal" />
    <path d="M58 34v13" className="stroke-dark" strokeWidth="4" strokeLinecap="round" />
    <g className="stroke-metal" strokeWidth="2" strokeLinecap="round">
      <path d="M58 13v4M20 34l3.500 2M96 34l-3.500 2M14 78l4-2M102 78l-4-2" />
    </g>
    <rect x="122" y="27" width="112" height="64" rx="5" className="fill-dark" />
    <text x="136" y="67" className="fill-water font-code text-title">
      0:42
    </text>
    <g className="fill-none stroke-water motion-safe:animate-press">
      <Wifi x={210} y={60} />
    </g>
    {[258, 310, 362].map((x) => (
      <rect key={x} x={x} y="43" width="40" height="22" rx="11" className={x === 362 ? 'fill-water' : 'fill-metal'} />
    ))}
    <g className="fill-none stroke-knob">
      <Wifi x={382} y={83} />
    </g>
    <g className="fill-none stroke-edge" strokeWidth="2">
      <path d="M210 97v46M382 97v46" />
    </g>
    <g className="fill-ink text-small font-strong">
      <text x="210" y="162" textAnchor="middle">
        until this blinks
      </text>
      <text x="418" y="162" textAnchor="end">
        Hold 3 seconds
      </text>
    </g>
  </svg>
)
