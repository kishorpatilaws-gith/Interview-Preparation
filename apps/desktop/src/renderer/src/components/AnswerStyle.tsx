import { ANSWER_STYLES, type AnswerStyle } from "../../../shared/types";

export const styleAbout = (id: AnswerStyle): string => ANSWER_STYLES.find((style) => style.id === id)?.about ?? "";

interface Props {
  value: AnswerStyle;
  onChange(style: AnswerStyle): void;
}

export function AnswerStyleSelect({ value, onChange }: Props) {
  return (
    <select
      className="answer-style"
      aria-label="Answer style"
      data-setting="answer-style"
      value={value}
      onChange={(e) => onChange(e.target.value as AnswerStyle)}
    >
      {ANSWER_STYLES.map((style) => (
        <option key={style.id} value={style.id}>
          {style.label}
        </option>
      ))}
    </select>
  );
}

/** Under the background line before a session: how this call's answers will be shaped. */
export function AnswerStyleBar({ value, onChange }: Props) {
  return (
    <div className="bgbar stylebar">
      <span>Answers</span>
      <AnswerStyleSelect value={value} onChange={onChange} />
      <span className="bg-summary" title={styleAbout(value)}>
        {styleAbout(value)}
      </span>
    </div>
  );
}
