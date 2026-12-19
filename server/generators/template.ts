import { charCount } from "../../shared/checks.ts";
import { CHANNELS, isGraduate, ITEM_KINDS } from "../../shared/channels.ts";
import { clock, longDate, shortDate } from "../../shared/dates.ts";
import type { Asset, ApproachId, Brief, CampaignItem, ChannelId, Concept, CopyContent, ItemKind, ThemeId } from "../../shared/types.ts";
import type { GenerationContext, OptionText, TextGenerator } from "./types.ts";

/** First candidate that fits. If none does, cut the last one at a word boundary. */
function fit(max: number, ...candidates: string[]): string {
  const found = candidates.find((c) => charCount(c) <= max);
  if (found) return found;
  const words = candidates.at(-1)!.split(" ");
  while (words.length > 1 && charCount(words.join(" ")) > max) words.pop();
  return [...words.join(" ")].slice(0, max).join("").replace(/[,;:.-]+$/, "");
}

interface Angle { hook: string[]; line: string[]; body: string[]; points: [string, string, string] }
/** The words for each message angle. Hooks fit 30 characters and lines fit 90, Google's limits. */
const ANGLES: Record<ThemeId, Angle> = {
  stories: {
    hook: ["Meet students like you", "Hear it from students", "First year, honestly"],
    line: ["Current students talk about their first year, good days and hard ones.", "Ask current students what they wish they had known.", "Real classes, real roommates, real answers from current students."],
    body: ["Current students walk through an ordinary week: classes, jobs, friends and the parts nobody warns you about. Then they take your questions.", "Brochures only say so much. Spend an hour with current students who remember choosing a college and can tell you what surprised them."],
    points: ["Hear from current students in their own words", "Ask anything in a live Q&A", "See what a normal week looks like"],
  },
  affordability: {
    hook: ["Talk real costs early", "Ask us about aid", "What does college cost?"],
    line: ["See how aid, scholarships and work-study fit together.", "Bring your cost questions to people who answer them daily.", "Learn which forms matter and when they are due."],
    body: ["Sticker prices rarely tell the whole story. Our aid team explains costs line by line, shows you how to compare offers and points out the deadlines that matter.", "Cost should be an early conversation. Find out what kinds of aid exist, how to apply and what to ask every college on your list."],
    points: ["See a full year of costs, line by line", "Learn how to apply for aid and scholarships", "Get the dates that matter in one place"],
  },
  belonging: {
    hook: ["Find your people", "See where you might fit", "Meet the community"],
    line: ["Clubs, housing and traditions, from the people who run them.", "Meet club leaders, housing staff and future classmates.", "See what happens on campus after class ends."],
    body: ["A campus is mostly people. Meet club leaders, residence staff and other visitors, and get a feel for life at Connected University outside the classroom.", "From first-week nerves to late-night study groups, hear how students found their community here and what helped."],
    points: ["Meet students from clubs and housing", "Learn how support works on campus", "Connect with other future students"],
  },
  careers: {
    hook: ["Explore career paths", "Study with a direction", "Where could this lead?"],
    line: ["See how advising, internships and projects connect to your interests.", "Talk with advisors about the paths students explore.", "Ask faculty how coursework connects to working life."],
    body: ["You don't need a ten-year plan. Faculty and career advisors show how courses, projects and internships can help you work out what you want to do next.", "Find out how students explore careers while they study, what support is on offer and which questions to ask before you choose a program."],
    points: ["Meet career advisors and faculty", "See how internships fit into a degree", "Get questions to ask about any program"],
  },
};

/** Graduate programs need different words: no roommates, housing or first-year nerves. */
const GRADUATE_ANGLES: Record<ThemeId, Angle> = {
  stories: {
    hook: ["Hear it from students", "Meet students like you", "Work, study and life"],
    line: ["Current students explain how they fit study around work.", "Ask current students what they wish they had known.", "Real schedules and real answers from current students."],
    body: ["Current students walk through an ordinary week: work, classes, family and what gives when things get busy. Then they take your questions.", "Program pages only say so much. Spend an hour with current students who weighed up the same decision and can tell you what surprised them."],
    points: ["Hear how students balance work and study", "Ask anything in a live Q&A", "See what a normal week looks like"],
  },
  affordability: {
    hook: ["Talk real costs early", "Ask about funding", "Plan the cost with us"],
    line: ["See how tuition, employer support and aid fit together.", "Bring your cost questions to people who answer them daily.", "Learn what to ask your employer about tuition support."],
    body: ["Going back to study is a financial decision. Our team explains costs line by line, the kinds of aid that exist and what to ask your employer.", "Find out what the full program costs, how payment works term by term and which questions to ask every school on your list."],
    points: ["See the full program cost, line by line", "Learn what to ask about employer support", "Get the dates that matter in one place"],
  },
  belonging: {
    hook: ["Meet your future cohort", "Find your people", "Meet the community"],
    line: ["Meet students, alumni and faculty from the program.", "See how a cohort works together, online and in person.", "Find out who you would study with, and how."],
    body: ["Much of graduate study is the people you do it with. Meet students, alumni and faculty, and see how the cohort works together.", "Hear how students from different fields share projects, swap advice and stay in touch, and find out what support there is."],
    points: ["Meet students, alumni and faculty", "See how group work runs in practice", "Connect with other future students"],
  },
  careers: ANGLES.careers,
};
const angleFor = (brief: Brief, theme: ThemeId) => (isGraduate(brief.program) ? GRADUATE_ANGLES : ANGLES)[theme];

const pick = <T>(list: T[], i: number) => list[i % list.length];
/** "Parents of..." to "parents of...", but leave "MBA" alone. */
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

const sentence = (s: string) => (/[.?!]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

type Item = [ItemKind, string, string];
interface Idea { name: string; pitch: string; strength: string; theme: ThemeId; approach: ApproachId; items: Item[]; offer: string }

const IDEAS: Idea[] = [
  {
    name: "A day in the life", theme: "stories", approach: "balanced",
    pitch: "Current students show what an ordinary week is really like, then take questions.",
    strength: "Students trust other students more than they trust a college's own ads.",
    items: [["webinar", "Ask a first-year anything", "Four current students, no script, live questions."], ["class", "Sit in on a real class", "A 30-minute first-year class, taught as usual."], ["brochure", "First year, honestly", "A week-by-week look at first year, written with students."]],
    offer: "Application fee waived for everyone who attends",
  },
  {
    name: "College costs, made clear", theme: "affordability", approach: "low_cost",
    pitch: "Families leave knowing what a year costs and which deadlines matter.",
    strength: "Cost is often the first worry for families, and it brings parents into the conversation.",
    items: [["webinar", "Aid and scholarships explained", "How aid works, which forms matter and when they are due."], ["session", "Your costs, one to one", "20 minutes with an aid advisor, with your own questions."], ["brochure", "The plain-language cost guide", "A full year of costs, line by line, with a checklist."]],
    offer: "A free one-to-one cost session, with an interpreter if you need one",
  },
  {
    name: "Find your people", theme: "belonging", approach: "reach",
    pitch: "A lively look at clubs, housing and the people you would meet.",
    strength: "Pictures of real campus life travel well on social, so this reaches the most new students.",
    items: [["tour", "Student-led campus tour", "Small groups, led by students, ending at the dining hall."], ["event", "Club and housing fair", "Forty clubs and the housing team in one place."], ["webinar", "Parents' evening online", "Safety, support and housing, for families who can't travel."]],
    offer: "Free lunch for each student and one guest",
  },
  {
    name: "Try a major", theme: "careers", approach: "balanced",
    pitch: "Students test a subject for an hour before they choose it.",
    strength: "It helps students who haven't decided, and shows you what each person is interested in.",
    items: [["class", "Choose a taster class", "Short classes across six subjects, taught by faculty."], ["session", "Meet a career advisor", "Talk through where your interests could lead."], ["webinar", "Alumni on changing their minds", "Graduates on how their plans changed while studying."], ["brochure", "The subject explorer", "Every major on one page each, with questions to ask."]],
    offer: "Priority booking for a fall class visit",
  },
];
const GRADUATE_IDEAS: Idea[] = [
  {
    name: "Study around your week", theme: "stories", approach: "balanced",
    pitch: "Current students show how they fit study around work and family.",
    strength: "Time is a common worry for working adults, and peers answer it best.",
    items: [["webinar", "A real student schedule", "Three students share their calendars and take questions."], ["class", "Join a live evening class", "Sit in on one hour of a current course."], ["brochure", "The week planner", "Sample schedules for different jobs and course loads."]],
    offer: "Application fee waived for everyone who attends",
  },
  {
    name: "The cost conversation", theme: "affordability", approach: "low_cost",
    pitch: "A clear look at program costs and how to raise them with your employer.",
    strength: "It works your warmest contacts first, and answers the question they are stuck on.",
    items: [["webinar", "Program costs, line by line", "Tuition, fees and payment timing, explained simply."], ["session", "Plan it one to one", "20 minutes with an advisor, with your own numbers."], ["brochure", "The employer conversation kit", "Questions to ask and a letter you can adapt."]],
    offer: "A free one-to-one planning session",
  },
  {
    name: "Meet your future cohort", theme: "belonging", approach: "reach",
    pitch: "An evening with the people you would study with.",
    strength: "It reaches people who haven't heard of the program, with a reason to turn up.",
    items: [["event", "Alumni and student evening", "Informal conversation, in person or online."], ["webinar", "How group work really runs", "Faculty and students on working together at a distance."], ["session", "Coffee with a student", "A 15-minute call with someone in your field."]],
    offer: "A guest pass to bring one colleague",
  },
  {
    name: "Test the next step", theme: "careers", approach: "balanced",
    pitch: "Professionals try the subject and talk through where they want to go.",
    strength: "It suits people comparing programs, and tells you what each person is working toward.",
    items: [["class", "A taster case session", "One case, one hour, with program faculty."], ["session", "Talk with a career advisor", "Look at your options before you commit."], ["webinar", "Alumni on changing direction", "Graduates on what they expected and what they found."], ["brochure", "Program guide", "Courses, formats and questions to ask any school."]],
    offer: "Free access to the taster class recording",
  },
];

/** The event in the brief belongs in every campaign. */
const KIND_OF: [RegExp, ItemKind][] = [[/webinar|online/i, "webinar"], [/counsel|advis/i, "session"], [/tour/i, "tour"], [/class/i, "class"]];

export const templateGenerator: TextGenerator = {
  name: "Templates",

  async concepts(brief: Brief): Promise<Concept[]> {
    const main: Item = [KIND_OF.find(([re]) => re.test(brief.eventType))?.[1] ?? "event", fit(60, brief.title), `The main ${brief.eventType.toLowerCase()}, ${shortDate(brief.date)} at ${clock(brief)}.`];
    return (isGraduate(brief.program) ? GRADUATE_IDEAS : IDEAS).map(({ items, ...idea }, i) => ({
      ...idea, id: `idea_${i + 1}`,
      items: [main, ...items].map(([kind, title, detail], j): CampaignItem => ({ id: `item_${j + 1}`, kind, title, detail })),
      eligibility: fit(160, `Open to ${lower(brief.audience)}. No earlier contact with us needed.`, `Open to ${lower(brief.audience)}`),
    }));
  },

  async optionText(brief: Brief): Promise<OptionText> {
    const grad = isGraduate(brief.program);
    const event = brief.eventType.toLowerCase();
    const who = brief.audience;
    return {
      meta: {
        audience: grad ? `${who}, ages 25 to 45, interested in further study` : `${who}, plus parents, on Instagram and Facebook`,
        reason: `Reaches people who haven't heard of you yet, and pictures sell a ${event} better than text does.`,
      },
      google_search: {
        audience: `People searching for ${brief.program} and similar programs`,
        reason: "They are already looking. Each registration costs more, but the interest is strong.",
      },
      linkedin: {
        audience: grad ? `Professionals who match: ${lower(who)}` : "School counselors, and parents in professional roles",
        reason: grad ? `Job title and experience targeting suits ${brief.program}. It costs the most per registration, so keep it focused.` : "Reaches the adults who help students choose. It costs the most per registration, so keep it small.",
      },
      retargeting: {
        audience: `Visitors to ${brief.program} pages in the last 30 days who didn't register`,
        reason: "Warm visitors often need a reminder. It depends on the other channels sending traffic first.",
      },
      organic: {
        audience: "Followers of Connected University, and friends of current students",
        reason: "No media cost, only production time. Good for student voices, but reach is limited.",
      },
      email: {
        audience: `Inquiries who agreed to email and match: ${lower(who)}`,
        reason: "The lowest cost per registration, because these people already asked to hear from you.",
      },
    };
  },

  async adCopy({ brief, concept, attempt }: GenerationContext, channel: ChannelId): Promise<CopyContent> {
    const a = angleFor(brief, concept.theme);
    const hook = pick(a.hook, attempt);
    const line = pick(a.line, attempt);
    const day = shortDate(brief.date);
    const event = brief.eventType.toLowerCase();
    const max = Object.fromEntries(CHANNELS[channel].fields.map((f) => [f.key, f.max]));
    switch (channel) {
      case "meta": return {
        primaryText: fit(max.primaryText, `${line} Join our ${brief.program} ${event} on ${day}.`, `${line} Join us on ${day}.`, line),
        headline: fit(max.headline, hook),
        description: fit(max.description, `${brief.eventType}, ${day}`, day),
      };
      case "google_search": return {
        headline1: fit(max.headline1, `${brief.program} ${brief.eventType}`, brief.program, brief.eventType),
        headline2: fit(max.headline2, hook),
        headline3: fit(max.headline3, pick([`Register for ${day}`, `Join us ${day}`, `Save the date: ${day}`], attempt)),
        description1: fit(max.description1, line),
        description2: fit(max.description2, `Free ${event} for ${brief.program} at Connected University. ${day}.`, `Free ${event} at Connected University on ${day}.`),
      };
      case "linkedin": return {
        introText: fit(max.introText, `${line} Join the Connected University ${brief.program} ${event} on ${day}.`, `${line} Join us on ${day}.`, line),
        headline: fit(max.headline, `${hook} at our ${brief.program} ${event}`, hook),
      };
      case "retargeting": return {
        headline: fit(max.headline, pick(["Still thinking it over?", "Questions? Bring them", "Come and see for yourself"], attempt)),
        longHeadline: fit(max.longHeadline, `${hook} at our ${brief.program} ${event} on ${day}`, `${hook} on ${day}`),
        description: fit(max.description, pick(a.line, attempt + 1)),
      };
      case "organic": return {
        caption: fit(max.caption, `${hook}. ${line}\n\nOur ${brief.program} ${event} is on ${day}. Tag someone who should come along, and register through the link in our bio.`, `${line} Join us on ${day}. Link in bio.`),
        altText: fit(max.altText, `Illustration for ${brief.title}, a Connected University ${event} on ${day}`, `Illustration for a Connected University ${event} on ${day}`),
      };
      case "email": return {
        subject: fit(max.subject, pick([`${hook} on ${day}`, `Your invitation: ${brief.eventType}, ${day}`, `Are you free on ${day}?`], attempt), `${hook} on ${day}`),
        preheader: fit(max.preheader, line),
        body: fit(max.body, ...[`\nYour offer: ${sentence(concept.offer)}`, ""].map((offer) => `Hi {{first_name}},\n\n${pick(a.body, attempt)}\n\nWhat: ${brief.title}\nWhen: ${longDate(brief.date)} at ${clock(brief)}\nCost: free${offer}\n\nQuestions before then? Reply to this email and a person will answer.\n\nThe Connected University team\nadmissions@connected.example.edu\n\nYou're getting this because you agreed to email from us. Unsubscribe: {{unsubscribe_link}}`)),
        cta: fit(max.cta, pick(["Register now", "Save my spot", "Sign me up"], attempt)),
      };
    }
  },

  async landingPage({ brief, concept, attempt }) {
    const a = angleFor(brief, concept.theme);
    const when = `${longDate(brief.date)} at ${clock(brief)}`;
    const body = pick(a.body, attempt);
    const points = [...concept.items.filter((i) => i.kind !== "brochure").map((i) => fit(110, `${ITEM_KINDS[i.kind]}: ${i.title}`, i.title)), ...a.points];
    return {
      seoTitle: fit(60, `${brief.title} | Connected University`, brief.title, `${brief.eventType} | Connected University`),
      headline: fit(80, pick([`${a.hook[0]} at our ${brief.program} ${brief.eventType.toLowerCase()}`, brief.title, `${pick(a.hook, attempt)}: ${brief.title}`], attempt), brief.title),
      subheadline: fit(160, `${when}. ${pick(a.line, attempt)}`, `${when}.`),
      body: fit(600, `${body}\n\nThis ${brief.eventType.toLowerCase()} is free. ${sentence(concept.offer)}\n\nWho can take part: ${sentence(concept.eligibility)}`, `${body}\n\nThis ${brief.eventType.toLowerCase()} is free. It's designed for ${lower(brief.audience)}.`, body),
      point1: points[0], point2: points[1], point3: points[2],
      cta: pick(["Register now", "Save my spot", "Sign me up"], attempt),
      disclaimer: "Attending this event does not guarantee admission, financial aid or any outcome. Connected University is fictional.",
    };
  },

  async brochure({ brief, concept, attempt }) {
    const a = angleFor(brief, concept.theme);
    const parts = concept.items.filter((i) => i.kind !== "brochure");
    const section = (n: number) => parts[n]
      ? { title: fit(60, parts[n].title), text: fit(240, `${ITEM_KINDS[parts[n].kind]}. ${sentence(parts[n].detail)}`) }
      : { title: fit(60, a.hook[n]), text: fit(240, pick(a.line, attempt + n)) };
    const [one, two, three] = [0, 1, 2].map(section);
    return {
      title: fit(60, pick([concept.name, pick(a.hook, attempt), brief.title], attempt), concept.name),
      intro: fit(260, pick(a.body, attempt), pick(a.line, attempt)),
      section1Title: one.title, section1: one.text, section2Title: two.title, section2: two.text, section3Title: three.title, section3: three.text,
      offer: fit(160, sentence(concept.offer)), eligibility: fit(180, sentence(concept.eligibility)),
      cta: pick(["Register now", "Save my spot", "Sign me up"], attempt),
    };
  },

  async form({ brief, attempt }) {
    const year = Number(brief.date.slice(0, 4));
    return {
      title: fit(80, `Register for ${brief.title}`, `Register for our ${brief.eventType.toLowerCase()}`),
      intro: pick(["It takes less than a minute. We'll email your confirmation and joining details.", "Tell us who's coming and we'll email you everything you need for the day.", "Fill this in and look out for a confirmation email with the details."], attempt),
      submitLabel: pick(["Register now", "Save my spot", "Sign me up"], attempt),
      thankYou: `Thanks for registering. Look out for an email about ${shortDate(brief.date)}.`,
      fields: [
        { id: "first_name", label: "First name", type: "text", required: true },
        { id: "last_name", label: "Last name", type: "text", required: true },
        { id: "email", label: "Email address", type: "email", required: true },
        isGraduate(brief.program)
          ? { id: "experience", label: "Years of work experience", type: "select", required: false, choices: ["Under 3", "3 to 5", "6 to 10", "Over 10"] }
          : { id: "grad_year", label: "High school graduation year", type: "select", required: false, choices: [`${year}`, `${year + 1}`, `${year + 2}`, "Already graduated"] },
        { id: "question", label: "What would you like to ask us?", type: "text", required: false },
        { id: "email_consent", label: "Yes, Connected University may email me about this event and my application. I can unsubscribe at any time.", type: "checkbox", required: false, purpose: "email_consent" },
      ],
    };
  },
  drafts(ctx, jobs) {
    return Promise.all(jobs.map(({ type, channel }): Promise<Asset["content"]> =>
      type === "ad" ? this.adCopy(ctx, channel!) : type === "landing_page" ? this.landingPage(ctx) : type === "brochure" ? this.brochure(ctx) : this.form(ctx)));
  },
};
