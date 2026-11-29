import type { QuestionStatus } from "@moddeck/shared";

/** The export follows the host's interface language: `?lang=th` or `?lang=en` (the default). */
export type ExportLang = "th" | "en";

export const exportLang = (value: unknown): ExportLang => (value === "th" ? "th" : "en");

type ShownStatus = Exclude<QuestionStatus, "deleted">;

interface Labels {
  polls: readonly string[];
  words: readonly string[];
  questions: readonly string[];
  kmutt: string;
  guest: string;
  yes: string;
  no: string;
  anonymous: string;
  counted: string;
  removed: string;
  hiddenWord: string;
  question: Record<ShownStatus, string>;
}

export const LABELS: Record<ExportLang, Labels> = {
  en: {
    polls: [
      "Slide",
      "Question",
      "Name",
      "Login",
      "Student ID",
      "Answer",
      "Answered at",
      "After reopen",
      "Status",
    ],
    words: ["Slide", "Question", "Name", "Login", "Student ID", "Word", "Sent at", "Status"],
    questions: ["Question", "Author", "Upvotes", "Status", "Asked at"],
    kmutt: "KMUTT",
    guest: "Guest",
    yes: "Yes",
    no: "No",
    anonymous: "Anonymous",
    counted: "Counted",
    removed: "Removed, not counted",
    hiddenWord: "Hidden, not counted",
    question: { visible: "Open", highlighted: "Pinned", answered: "Answered", hidden: "Hidden" },
  },
  th: {
    polls: [
      "สไลด์",
      "คำถาม",
      "ชื่อ",
      "เข้าด้วย",
      "รหัสนักศึกษา",
      "คำตอบ",
      "เวลาที่ตอบ",
      "ตอบหลังเปิดใหม่",
      "สถานะ",
    ],
    words: ["สไลด์", "คำถาม", "ชื่อ", "เข้าด้วย", "รหัสนักศึกษา", "คำ", "เวลาที่ส่ง", "สถานะ"],
    questions: ["คำถาม", "ผู้ถาม", "โหวต", "สถานะ", "เวลาที่ถาม"],
    kmutt: "KMUTT",
    guest: "Guest",
    yes: "ใช่",
    no: "ไม่ใช่",
    anonymous: "ไม่ระบุชื่อ",
    counted: "นับ",
    removed: "ถูกนำออก ไม่นับ",
    hiddenWord: "ซ่อนแล้ว ไม่นับ",
    question: {
      visible: "ยังไม่ได้ตอบ",
      highlighted: "ปักหมุด",
      answered: "ตอบแล้ว",
      hidden: "ซ่อนแล้ว",
    },
  },
};
