import { expect, test } from "bun:test";
import { isGrounded, repairElicitIntake, repairFinalizeIntake } from "../shared/catalog.ts";
import type { IntakeBrief } from "../shared/types.ts";

const brief = (narrative: string): IntakeBrief => ({
  persona: "client", matter_area: "employment", contact_name: "Pat Example", narrative,
});
const contact = (narrative: string, suggestions: string[], recommended = suggestions[0] ?? "") =>
  repairElicitIntake({ fields: [{ id: "contact_detail", suggestions, recommended }] }, brief(narrative))
    .fields.find((f) => f.id === "contact_detail")!;

test("invented contact details are dropped and the field starts empty", () => {
  const field = contact("I was fired on Monday.", ["pat@example.com", "555-123-4567", "Phone number"]);
  expect(field.suggestions).toEqual([]);
  expect(field.recommended).toBe("");
  expect(field.required).toBe(true);
});

test("contact details the person wrote are kept, whatever the formatting", () => {
  const field = contact("Call me at 555 010 7788 or Pat.Real@example.org.", ["(555) 010-7788", "pat.real@example.org", "555-010-9999"]);
  expect(field.suggestions).toEqual(["(555) 010-7788", "pat.real@example.org"]);
});

test("the field is also empty when the model omits it", () => {
  const field = repairElicitIntake({}, brief("I was fired.")).fields.find((f) => f.id === "contact_detail")!;
  expect(field.recommended).toBe("");
});

test("a deadline date the person did not give is removed; their own words stay", () => {
  const flag = (note: string, narrative: string) =>
    repairElicitIntake({ urgency_flag: { level: "urgent", reason: "Deadline", deadline_note: note } }, brief(narrative)).urgency_flag!;
  expect(flag("Friday, 2026-12-29", "I must sign by this Friday").deadline_note).toBe("");
  expect(flag("Sign by this Friday", "I must sign by this Friday").deadline_note).toBe("Sign by this Friday");
  expect(flag("Hearing on March 3, 2027", "The hearing is 03/03/2027, I mean March 3").deadline_note).toBe("Hearing on March 3, 2027");
  expect(flag("x", "y").level).toBe("urgent");
});

test("the final record keeps dates from the confirmed answers", () => {
  const out = repairFinalizeIntake(
    { summary: "s", urgency: { level: "urgent", reason: "r", deadline_note: "By January 9" } },
    brief("I was fired."), { key_dates: "January 9" },
  );
  expect(out.urgency.deadline_note).toBe("By January 9");
  expect(isGrounded("By January 10", "January 9")).toBe(false);
});

test("placeholder names are never preselected for the conflict check", () => {
  const field = (raw: unknown, b: IntakeBrief, id: string) => repairElicitIntake(raw, b).fields.find((f) => f.id === id)!;
  const anonymous = { ...brief("I was fired by Acme Example LLC."), contact_name: "" };
  const placeholder = { fields: [{ id: "full_name", suggestions: ["Your full legal name", "John Doe"], recommended: "Your full legal name" }] };
  expect(field(placeholder, anonymous, "full_name")).toMatchObject({ suggestions: [], recommended: "" });
  expect(field({}, anonymous, "full_name").recommended).toBe("");
  expect(field({}, anonymous, "opposing_parties").recommended).toBe("");
  expect(field(placeholder, brief("x"), "full_name").recommended).toBe("Pat Example");
});
