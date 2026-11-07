import type { BusinessSettings } from "../domain/types";

/**
 * Copper Fern Salon is a fictional business used for the demo. Phone numbers use
 * the 555-01xx range reserved for fiction.
 */
export function demoBusinessSettings(): BusinessSettings {
  return {
    business: {
      name: "Copper Fern Salon",
      tagline: "Hair, color and grooming on Larkspur Avenue",
      phone: "+15035550100",
      transferNumber: "+15035550101",
      address: "418 Larkspur Ave, Portland, OR 97214",
      timeZone: "America/Los_Angeles",
      website: "copperfern.example",
      email: "hello@copperfern.example",
    },
    hours: {
      mon: [],
      tue: [{ open: "09:00", close: "19:00" }],
      wed: [{ open: "09:00", close: "19:00" }],
      thu: [{ open: "09:00", close: "20:00" }],
      fri: [{ open: "09:00", close: "19:00" }],
      sat: [{ open: "09:00", close: "17:00" }],
      sun: [],
    },
    closures: [
      { date: "2026-11-26", reason: "Thanksgiving" },
      { date: "2026-12-25", reason: "Christmas Day" },
      { date: "2027-01-01", reason: "New Year's Day" },
    ],
    services: [
      {
        id: "cut-style",
        name: "Haircut & style",
        durationMin: 60,
        bufferAfterMin: 10,
        priceUsd: 68,
        description: "Consultation, wash, precision cut and finish.",
        aliases: [
          "haircut and style",
          "haircut & style",
          "cut and style",
          "cut & style",
          "women's haircut",
          "womens haircut",
          "women's cut",
          "womens cut",
          "ladies cut",
          "long haircut",
          "long hair cut",
        ],
      },
      {
        id: "short-cut",
        name: "Short haircut",
        durationMin: 30,
        bufferAfterMin: 10,
        priceUsd: 42,
        description: "Clipper or scissor cut for short hair, finished with a quick style.",
        aliases: [
          "short haircut",
          "short hair cut",
          "short cut",
          "men's haircut",
          "mens haircut",
          "men's cut",
          "mens cut",
          "buzz cut",
          "fade",
          "clipper cut",
        ],
      },
      {
        id: "kids-cut",
        name: "Kids' cut",
        durationMin: 30,
        bufferAfterMin: 10,
        priceUsd: 28,
        description: "For children under 12.",
        aliases: ["kids cut", "kid's cut", "kids haircut", "child's haircut", "children's haircut", "my son", "my daughter"],
      },
      {
        id: "blowout",
        name: "Blowout",
        durationMin: 45,
        bufferAfterMin: 10,
        priceUsd: 45,
        description: "Wash and blow-dry style.",
        aliases: ["blowout", "blow out", "blow dry", "blow-dry", "blowdry"],
      },
      {
        id: "color",
        name: "Single-process color",
        durationMin: 90,
        bufferAfterMin: 15,
        priceUsd: 95,
        description: "All-over color or root touch-up. First-time color clients need a patch test 48 hours before.",
        aliases: ["single process color", "single-process color", "color", "colour", "hair color", "dye", "root touch up", "root touch-up", "roots"],
      },
      {
        id: "highlights",
        name: "Partial highlights",
        durationMin: 120,
        bufferAfterMin: 15,
        priceUsd: 140,
        description: "Foil highlights around the face and crown, toner included.",
        aliases: ["partial highlights", "highlights", "highlight", "balayage", "foils"],
      },
      {
        id: "beard",
        name: "Beard trim",
        durationMin: 20,
        bufferAfterMin: 5,
        priceUsd: 20,
        description: "Shape-up and line-up with a hot towel.",
        aliases: ["beard trim", "beard", "beard shape up", "shape up", "line up"],
      },
    ],
    staff: [
      {
        id: "maya",
        name: "Maya",
        role: "Owner and senior stylist",
        serviceIds: ["cut-style", "short-cut", "kids-cut", "blowout", "color", "highlights", "beard"],
        daysOff: [],
        color: "#b4532a",
      },
      {
        id: "jordan",
        name: "Jordan",
        role: "Stylist and barber",
        serviceIds: ["cut-style", "short-cut", "kids-cut", "blowout", "beard"],
        daysOff: ["wed"],
        color: "#3f6b4f",
      },
      {
        id: "priya",
        name: "Priya",
        role: "Color specialist",
        serviceIds: ["cut-style", "blowout", "color", "highlights"],
        daysOff: ["thu"],
        color: "#5b5f97",
      },
    ],
    booking: {
      slotStepMin: 15,
      minLeadMin: 120,
      maxDaysAhead: 60,
      cancellationNoticeHours: 24,
    },
    greeting:
      "Thanks for calling Copper Fern Salon, this is Fern, the virtual receptionist. I can book, move or cancel an appointment, answer questions, or take a message. How can I help?",
    voice: {
      browserVoice: null,
      rate: 1.05,
      pitch: 1,
      phoneVoiceId: "",
    },
    faq: [
      {
        id: "parking",
        question: "Where can I park?",
        answer:
          "There is free two-hour street parking on Larkspur Avenue, and four customer spots in the small lot behind the building.",
        keywords: ["park", "parking", "car", "lot", "street"],
      },
      {
        id: "payment",
        question: "How can I pay?",
        answer: "We take all major cards, Apple Pay and Google Pay, and cash. We don't take checks.",
        keywords: ["pay", "payment", "card", "cash", "credit", "apple pay", "check", "tip", "tips"],
      },
      {
        id: "cancellation-policy",
        question: "What is your cancellation policy?",
        answer:
          "Please give us at least 24 hours notice to cancel or move an appointment. Late cancellations and no-shows may be charged half the service price.",
        keywords: ["cancellation policy", "policy", "late", "no-show", "fee", "notice"],
      },
      {
        id: "walk-ins",
        question: "Do you take walk-ins?",
        answer:
          "Walk-ins are welcome when a chair is free, but booking ahead is the best way to be seen at a time that suits you.",
        keywords: ["walk", "walk-in", "walk in", "without appointment", "drop in"],
      },
      {
        id: "patch-test",
        question: "Do I need a patch test for color?",
        answer:
          "Yes. First-time color clients need a quick patch test at least 48 hours before the color appointment. It's free and takes five minutes.",
        keywords: ["patch", "patch test", "allergy", "allergic", "sensitive", "skin test"],
      },
      {
        id: "gift-cards",
        question: "Do you sell gift cards?",
        answer: "Yes, gift cards are available in any amount at the front desk or by phone with the team.",
        keywords: ["gift", "gift card", "voucher", "present"],
      },
      {
        id: "accessibility",
        question: "Is the salon accessible?",
        answer: "Yes. The entrance is step-free, and we have an accessible restroom and a height-adjustable wash basin.",
        keywords: ["wheelchair", "accessible", "accessibility", "step", "stairs", "disabled"],
      },
      {
        id: "products",
        question: "What products do you use?",
        answer: "We use a vegan, cruelty-free product line and sell travel sizes at the front desk.",
        keywords: ["product", "products", "shampoo", "vegan", "cruelty", "brand"],
      },
    ],
  };
}
