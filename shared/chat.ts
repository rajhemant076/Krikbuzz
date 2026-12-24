import { z } from "zod";
export const messageSchema = z.object({
  id: z.string(),
  name: z.string(),
  text: z.string(),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof messageSchema>;
export type SideEvent =
  | import("./recap.js").Recap
  | { type: "chat"; message: ChatMessage }
  | { type: "chat_history"; messages: ChatMessage[] }
  | { type: "commentary"; ballSeq: number; commentary: string; source: "ai" };
