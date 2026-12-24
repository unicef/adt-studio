import { Trans } from "@lingui/react/macro"
import { EXAMPLE } from "./examples"
import { Arrow, Frame, INK, Lines, PairNames, Placed, Sheet, Tablet, Tick, Words } from "./parts"

function PickExercise() {
  return (
    <>
      <Words x={0} y={0}>{EXAMPLE.exercises.pick}</Words>
      {[0, 32, 64].map((left) => (
        <i
          key={left}
          className="absolute top-5 block size-6 rounded-full"
          style={left === 32 ? { left, background: "#fdb022", outline: `2.5px solid ${INK}`, outlineOffset: 1.5 } : { left, background: "#e6e8ef", boxShadow: "inset 1px 1px 1px #fff,0 1px 2px #2a2f4f40" }}
        />
      ))}
    </>
  )
}

function WriteExercise() {
  return (
    <>
      <Words x={0} y={0}>{EXAMPLE.exercises.write}</Words>
      <Lines at={[[0, 28, 30], [0, 44, 44]]} />
      <i className="absolute top-[30px] left-9 block h-0.5 w-[52px] rounded-[1px]" style={{ background: INK }} />
      <i className="absolute top-[46px] left-[50px] block h-0.5 w-[38px] rounded-[1px]" style={{ background: INK }} />
    </>
  )
}

const PART = "h-[18px] rounded-[9px] bg-(--d) px-2 text-[11px] leading-[18px] font-semibold whitespace-nowrap text-white"

/** One page with two exercises: cut in two parts, or kept whole. */
export function SplitPicture({ whole }: { whole: boolean }) {
  return (
    <>
      <Sheet x={20} y={18} w={106} h={150}>
        <b className="absolute inset-x-0 top-[7px] text-center text-[11px] leading-4 font-semibold text-[#5f6475]">
          <Trans>Page 12</Trans>
        </b>
      </Sheet>
      <Placed x={29} y={46} w={88} h={50}>
        <PickExercise />
      </Placed>
      <Placed x={29} y={108} w={88} h={50}>
        <WriteExercise />
      </Placed>
      <Placed x={4} y={92} shown={!whole}>
        <svg width="124" height="22" viewBox="0 0 124 22" fill="none" stroke="var(--on)" strokeWidth="2" strokeLinecap="round" className="block">
          <path d="M24 11H122" stroke="var(--d)" strokeDasharray="5 5" />
          <circle cx="4.500" cy="5" r="3" />
          <circle cx="4.500" cy="17" r="3" />
          <path d="M7 7 19 15M7 15 19 7" />
        </svg>
      </Placed>
      <Arrow x={129} y={78} />
      <Frame box={whole ? { x: 168, y: 30, w: 106, h: 132 } : { x: 168, y: 20, w: 106, h: 68 }} />
      <Frame box={whole ? { x: 168, y: 94, w: 106, h: 68 } : { x: 168, y: 104, w: 106, h: 68 }} shown={!whole} />
      <Placed x={177} y={whole ? 46 : 32} w={88} h={50}>
        <PickExercise />
      </Placed>
      <Placed x={177} y={whole ? 104 : 116} w={88} h={50}>
        <WriteExercise />
      </Placed>
      <Placed x={178} y={whole ? 21 : 11} className={PART}>
        <Trans>Part 1</Trans>
      </Placed>
      <Placed x={178} y={95} shown={!whole} className={PART}>
        <Trans>Part 2</Trans>
      </Placed>
    </>
  )
}

const GREEN = "#3fa87a"

/** The same exercise, printed and ready to answer. */
export function ActivitiesPicture({ on }: { on: boolean }) {
  const { question, answers } = EXAMPLE.quiz
  return (
    <>
      <Sheet x={19} y={18} w={112} h={126}>
        <Words x={10} y={10} w={94} className="font-semibold">{question}</Words>
        {answers.map((answer, index) => (
          <Words key={answer} x={10} y={45 + index * 24}>{`${"abc"[index]})  ${answer}`}</Words>
        ))}
      </Sheet>
      <Tablet x={147} y={10} w={126} h={138} inset="9px" camera={{ x: 4, y: 66 }}>
        <Words x={9} y={7} w={92} className="font-semibold">{question}</Words>
        {answers.map((answer, index) => {
          const right = index === 1
          return (
            <div
              key={answer}
              className="absolute inset-x-2 h-[22px] rounded-lg"
              style={{
                top: 40 + index * 26,
                background: right ? "color-mix(in srgb,#4fb889 24%,#fff)" : "linear-gradient(#fff,#f3f4f8)",
                boxShadow: right ? `0 0 0 2px ${GREEN}` : "0 0 0 1px #d5d8e2,0 2px 3px #2a2f4f26",
              }}
            >
              <i className="absolute top-1 left-2 block size-3.5 rounded-full border-2" style={right ? { borderColor: GREEN, background: GREEN, boxShadow: "inset 0 0 0 2.5px #fff" } : { borderColor: "#8a90a0" }} />
              <Words x={26} y={3}>{answer}</Words>
              {right && (
                <span className="absolute top-0.5 right-[5px]">
                  <Tick size={18} />
                </span>
              )}
            </div>
          )
        })}
      </Tablet>
      <PairNames names={[<Trans key="off">Off</Trans>, <Trans key="on">On</Trans>]} now={on ? 1 : 0} />
    </>
  )
}
