import { describe, expect, it } from "vitest";
import type { Appointment, Channel, Db } from "@/core/domain/types";
import { appointment } from "./helpers";
import { demoAgent } from "./harness";

type Step = [say: string, reply: RegExp, tools?: string[]];

interface Flow {
  name: string;
  now?: string;
  channel?: Channel;
  from?: string;
  existing?: () => Appointment[];
  steps: Step[];
  check?: (db: Readonly<Db>) => void;
  outcome?: string;
  status?: string;
}

const SAT_MORNING = "2026-11-07T10:00"; // open; the front desk is staffed
const MONDAY = "2026-11-09T12:00"; // closed all day

const samBooking = () => [
  appointment({
    serviceId: "cut-style",
    staffId: "maya",
    start: "2026-11-13T19:00:00Z", // Friday 11:00 local
    end: "2026-11-13T20:00:00Z",
    customerName: "Sam Rivera",
    customerPhone: "+15035550142",
  }),
];

const flows: Flow[] = [
  {
    name: "books an exact time, then collects name and phone",
    steps: [
      ["I'd like a short haircut next Tuesday at 3pm", /Good news.*Tuesday, November 10 at 3 PM.*Shall I book/, ["check_availability"]],
      ["yes please", /first and last name/],
      ["Sam Rivera", /phone number/],
      ["503 555 0142", /You're all set, Sam!.*CF-\d{4}.*ending in 0142/, ["book_appointment"]],
      ["no, that's all", /Thanks for calling Copper Fern Salon/, ["end_call"]],
    ],
    outcome: "booked",
    check: (db) => {
      expect(db.appointments).toHaveLength(1);
      expect(db.outbox[0]).toMatchObject({ kind: "confirmation", to: "+15035550142", status: "demo" });
      expect(db.outbox[0]?.body).toMatch(/Short haircut with (Maya|Jordan) on Tue, Nov 10 at 3:00 PM/);
    },
  },
  {
    name: "clarifies a generic haircut and offers spread-out times",
    steps: [
      ["Can I get a haircut?", /haircut & style.*short haircut.*kids' cut/],
      ["the short one", /What day works best/],
      ["Wednesday afternoon", /On Wednesday, November 11 I have noon, 1:30 PM or 3 PM/, ["check_availability"]],
      ["the second one", /shall I book a short haircut with Maya on Wednesday, November 11 at 1:30 PM/],
      ["yes", /first and last name/],
      ["My name is Ava Chen", /phone number/],
      ["five oh three five five five oh one seven seven", /You're all set, Ava/, ["book_appointment"]],
    ],
    check: (db) => expect(db.appointments[0]).toMatchObject({ customerName: "Ava Chen", customerPhone: "+15035550177", staffId: "maya" }),
  },
  {
    name: "offers the closest alternatives when the time is taken",
    existing: () =>
      ["maya", "jordan"].map((staffId) =>
        appointment({ serviceId: "cut-style", staffId, start: "2026-11-10T23:00:00Z", end: "2026-11-11T00:00:00Z" }),
      ),
    steps: [
      ["short haircut next tuesday at 3", /3 PM is already taken. On Tuesday, November 10 I have 2 PM, 2:15 PM or 4:15 PM/],
      ["2:15 works", /Just to confirm.*2:15 PM/],
      ["yes, I'm Lee Okafor and my number is 503-555-0101", /You're all set, Lee/, ["book_appointment"]],
    ],
  },
  {
    name: "answers FAQs from the settings and knowledge base",
    steps: [
      ["What are your hours on Saturday?", /9 AM to 5 PM/, ["get_business_info"]],
      ["How much is a beard trim?", /\$20/, ["get_business_info"]],
      ["Do you take Apple Pay?", /Apple Pay/],
      ["thanks, bye", /Thanks for calling/, ["end_call"]],
    ],
    outcome: "answered",
  },
  {
    name: "comes back to the booking after a side question",
    steps: [
      ["I want a beard trim on Friday", /On Friday, November 13 I have/],
      ["where do I park?", /parking.*Would .*work for you\?/],
      ["the first one", /Just to confirm/],
    ],
  },
  {
    name: "answers a price question about the service being booked",
    steps: [
      ["Do you have anything for highlights next Friday afternoon?", /Which would you like\?/],
      ["How much are highlights?", /costs \$140.*Would .*work for you\?/, ["get_business_info"]],
      ["the second one please", /Just to confirm/],
    ],
  },
  {
    name: "reschedules after looking the booking up by phone",
    existing: samBooking,
    steps: [
      ["I need to move my appointment", /phone number the appointment is under/],
      ["503-555-0142", /I see your haircut & style with Maya on Friday, November 13 at 11 AM. When would you like/, ["find_appointments"]],
      ["Thursday at 2pm", /that's open. Shall I move your appointment to Thursday, November 12 at 2 PM/],
      ["yes", /Done!.*Thursday, November 12 at 2 PM.*texted/, ["reschedule_appointment"]],
      ["that's all, thanks", /Thanks for calling/],
    ],
    outcome: "rescheduled",
    check: (db) => {
      expect(db.appointments[0]?.start).toBe("2026-11-12T22:00:00Z");
      expect(db.outbox[0]?.kind).toBe("reschedule");
    },
  },
  {
    name: "cancels with confirmation and offers to rebook",
    existing: samBooking,
    steps: [
      ["I can't make it, please cancel my appointment", /phone number/],
      ["it's 503 555 0142", /Would you like me to cancel it\?/],
      ["yes", /is cancelled.*Would you like to book another time/, ["cancel_appointment"]],
      ["no thanks", /anything else/],
      ["bye", /Thanks for calling/],
    ],
    outcome: "cancelled",
    check: (db) => expect(db.appointments[0]?.status).toBe("cancelled"),
  },
  {
    name: "uses caller ID on the phone",
    channel: "phone",
    from: "+15035550142",
    existing: samBooking,
    steps: [
      ["I'd like to cancel", /I see your haircut & style.*cancel it\?/, ["find_appointments"]],
      ["yes", /cancelled/],
      ["yes", /What day would you like to come in instead/],
      ["Saturday the 21st at 10am", /Shall I book/],
      ["yes", /first and last name/],
      ["Sam Rivera", /calling from, ending in 0142/],
      ["yes", /You're all set, Sam/, ["book_appointment"]],
    ],
  },
  {
    name: "takes a message",
    steps: [
      ["Can I leave a message for Priya?", /message for Priya. What would you like it to say/],
      ["Please call me about a color correction", /who's calling/],
      ["Dana Whitfield", /number to call you back/],
      ["503 555 0123", /passed that on to Priya.*ending in 0123/, ["take_message"]],
      ["no, that's it", /Thanks for calling/],
    ],
    outcome: "message",
    check: (db) => expect(db.messages[0]).toMatchObject({ forWhom: "Priya", callerName: "Dana Whitfield", body: "Please call me about a color correction" }),
  },
  {
    name: "transfers to a human during opening hours",
    steps: [["Can I talk to a real person?", /transferring you to the front desk/, ["transfer_call"]]],
    outcome: "transferred",
    status: "transferred",
  },
  {
    name: "offers a message when the front desk is closed",
    now: MONDAY,
    steps: [
      ["I want to speak to someone", /front desk is closed.*take a message/],
      ["yes", /What would you like it to say/],
    ],
  },
  {
    name: "offers a transfer after repeated misunderstandings",
    steps: [
      ["purple monkey dishwasher", /didn't quite catch that/],
      ["blue elephant toaster", /connect you with someone/],
      ["no", /let's try again/],
    ],
  },
  {
    name: "drops a half-finished booking on request",
    steps: [
      ["I'd like highlights", /What day works best/],
      ["never mind", /dropped that/],
    ],
  },
  {
    name: "explains when a stylist does not offer the service",
    steps: [["Can I book color with Jordan on Friday?", /Jordan doesn't do single-process color, but Maya or Priya can/]],
  },
  {
    name: "says when the salon is closed that day",
    steps: [["Any openings Monday for a blowout?", /closed on Monday, November 9.*I have/]],
  },
];

describe("conversation flows (demo brain)", () => {
  it.each(flows)("$name", async (flow) => {
    const h = demoAgent(flow.now ?? SAT_MORNING, flow.existing?.() ?? []);
    const call = await h.call(flow.channel, flow.from);
    expect(call.greeting.text).toMatch(/Copper Fern Salon/);
    let last;
    for (const [say, reply, tools] of flow.steps) {
      last = await call.say(say);
      expect(last.agentTurn.text, `reply to "${say}"`).toMatch(reply);
      if (tools) expect(last.events.map((e) => e.name)).toEqual(expect.arrayContaining(tools));
    }
    const db = await h.store.read((d) => d);
    const record = db.calls.find((c) => c.id === call.id)!;
    if (flow.outcome) expect(record.outcome).toBe(flow.outcome);
    if (flow.status) expect(record.status).toBe(flow.status);
    flow.check?.(db);
  });

  it("marks an interrupted agent turn and keeps what the caller heard", async () => {
    const h = demoAgent(SAT_MORNING);
    const call = await h.call();
    const r = await call.say("I'd like a blowout on Friday");
    await call.say("the first one", { interruption: { turnId: r.agentTurn.id, heardChars: 24 } });
    const record = await h.store.read((db) => db.calls[0]!);
    const turn = record.turns.find((t) => t.id === r.agentTurn.id)!;
    expect(turn.interrupted).toBe(true);
    expect(turn.heardText).toBe(r.agentTurn.text.slice(0, 24).trim());
  });

  it("records per-turn latency and client metrics", async () => {
    const h = demoAgent(SAT_MORNING);
    const call = await h.call();
    const r = await call.say("What are your hours?");
    expect(r.agentTurn.latency).toMatchObject({ totalMs: expect.any(Number), toolsMs: expect.any(Number) });
    await call.say("thanks", { metrics: { turnId: r.agentTurn.id, roundTripMs: 120, ttsStartMs: 80 } });
    const record = await h.store.read((db) => db.calls[0]!);
    expect(record.turns.find((t) => t.id === r.agentTurn.id)?.latency).toMatchObject({ roundTripMs: 120, ttsStartMs: 80 });
  });

  it.each(["CF-482193", "CF-4821"])("cancels by confirmation code %s", async (code) => {
    const existing = appointment({ code, serviceId: "beard", staffId: "jordan", start: "2026-11-10T18:00:00Z", end: "2026-11-10T18:20:00Z" });
    const h = demoAgent(SAT_MORNING, [existing]);
    const call = await h.call();
    await call.say(`I need to cancel my appointment, the code is ${code}`);
    await call.say("yes");
    expect(await h.store.read((db) => db.appointments[0]!.status)).toBe("cancelled");
  });

  it("finalises on hang-up with a summary and sentiment", async () => {
    const h = demoAgent(SAT_MORNING);
    const call = await h.call();
    await call.say("This is ridiculous, I've been waiting forever and I'm frustrated");
    const ended = await h.agent.endCall(call.id);
    expect(ended).toMatchObject({ status: "completed", sentiment: "negative", outcome: "no-action" });
    expect(ended.summary).toMatch(/no booking/);
    await expect(call.say("hello?")).rejects.toThrow(/ended/);
  });
});
