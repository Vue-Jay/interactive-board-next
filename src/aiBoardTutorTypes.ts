/** A checked, finite local teaching result. No generated instructions execute. */
export type TutorSolution = {
  subject: 'Математика' | 'Физика' | 'Химия' | 'Русский язык';
  title: string;
  steps: {text: string; why: string}[];
  answer: string;
};
