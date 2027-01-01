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

test("scattered digits do not ground a fabricated phone number", () => {
  expect(isGrounded("555-123-4567", "Case 555, room 123, floor 4567.")).toBe(false);
  const field = contact("Case 555, room 123, floor 4567.", ["555-123-4567"]);
  expect(field.suggestions).toEqual([]);
});

test("written phones survive slash, dotted and country-code formatting", () => {
  expect(contact("Call 555/010/7788.", ["555/010/7788"]).suggestions).toEqual(["555/010/7788"]);
  expect(contact("Call 555.010.7788.", ["(555) 010-7788"]).suggestions).toEqual(["(555) 010-7788"]);
  expect(isGrounded("+1 555-010-7788", "Call 555-010-7788.")).toBe(true);
});

test("an ungrounded recommended contact is cleared even when another suggestion is grounded", () => {
  const field = contact("Call me at 555 010 7788.", ["555 010 7788"], "555-999-0000");
  expect(field.suggestions).toEqual(["555 010 7788"]);
  expect(field.recommended).toBe("555 010 7788");
});

test("email grounding ignores trailing punctuation", () => {
  expect(isGrounded("pat.real@example.org.", "Email Pat.Real@example.org please")).toBe(true);
});

test("a fabricated calendar date is not grounded by unrelated day and year fragments", () => {
  expect(isGrounded("March 3, 2027", "3rd floor in 2027")).toBe(false);
  expect(isGrounded("Hearing on March 3, 2027", "The hearing is 03/03/2027, I mean March 3")).toBe(true);
  expect(isGrounded("March 3, 2027", "The hearing is 3/3/27")).toBe(true);
});

test("full names match whole tokens, not substrings of another name", () => {
  const named = (narrative: string, suggestions: string[], recommended: string, contact_name = "") =>
    repairElicitIntake(
      { fields: [{ id: "full_name", suggestions, recommended }] },
      { ...brief(narrative), contact_name },
    ).fields.find((f) => f.id === "full_name")!;
  expect(named("My sister Anna Other was fired.", ["Ann", "Anna Other"], "Ann").suggestions).toEqual(["Anna Other"]);
  expect(named("José O'Brien and Mary-Jane called.", ["José O'Brien", "Mary-Jane", "Mary"], "Mary").suggestions)
    .toEqual(["José O'Brien", "Mary-Jane"]);
  expect(named("I was fired.", ["Pat Example"], "Pat Example", "Pat Example").recommended).toBe("Pat Example");
});

test("party placeholders and invented names are not recommended", () => {
  const field = repairElicitIntake({
    fields: [{
      id: "opposing_parties",
      suggestions: ["The other person's full name", "Acme Example LLC", "Invented Person"],
      recommended: "The other person's full name",
    }],
  }, brief("I was fired by Acme Example LLC.")).fields.find((f) => f.id === "opposing_parties")!;
  expect(field.suggestions).toContain("Acme Example LLC");
  expect(field.suggestions).not.toContain("Invented Person");
  expect(field.recommended).toBe("");
});

test("invented key dates are dropped from suggestions", () => {
  const field = repairElicitIntake({
    fields: [{ id: "key_dates", suggestions: ["March 3, 2027", "this Friday"], recommended: "March 3, 2027" }],
  }, brief("I must sign by this Friday.")).fields.find((f) => f.id === "key_dates")!;
  expect(field.suggestions).not.toContain("March 3, 2027");
  expect(field.recommended).not.toBe("March 3, 2027");
});

test("finalize drops invented contacts and parties and keeps confirmed ones", () => {
  const out = repairFinalizeIntake(
    {
      summary: "s",
      contact_detail: "555-000-1111",
      conflict_parties: [
        { name: "Invented Person", role: "opposing" },
        { name: "Acme Example LLC", role: "opposing" },
        { name: "The other person's full name", role: "opposing" },
      ],
    },
    brief("I was fired by Acme Example LLC. Call me at 555 010 7788."),
    {
      full_name: "Pat Example",
      contact_detail: "pat@example.com",
      opposing_parties: "The other person's full name",
    },
  );
  expect(out.contact_detail).toBe("pat@example.com");
  expect(out.conflict_parties.map((p) => p.name)).toEqual(["Acme Example LLC", "Pat Example"]);
});

test("finalize keeps a confirmed contact when the model reformats it", () => {
  const out = repairFinalizeIntake(
    { summary: "s", contact_detail: "(555) 010-7788" },
    brief("Call me at 555 010 7788."),
    { contact_detail: "555 010 7788", full_name: "Pat Example" },
  );
  expect(out.contact_detail).toBe("(555) 010-7788");
});
