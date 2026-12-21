import { TextContent } from "../base/common";
import { CriticResult } from "../base/critic";
import { BaseEvent, Message } from "../base/event";

/** The signed-in member (or agent) who sent a user message. */
export interface MessageAuthor {
  /** `member:<id>`, the id being the one `/auth/me` and `/auth/members` use. */
  id: string;
  name?: string | null;
}

export interface MessageEvent extends BaseEvent {
  sender?: string | null;

  /** Who sent this user message; absent without member sign-in. */
  author?: MessageAuthor | null;

  /**
   * The exact LLM message for this message event
   */
  llm_message: Message;

  /**
   * List of activated skill names
   */
  activated_skills: string[];

  /**
   * List of content added by agent context
   */
  extended_content: TextContent[];

  /**
   * Optional critic evaluation of the agent's work at this point.
   */
  critic_result?: CriticResult | null;
}
