import { Inject, Injectable, Optional } from '@nestjs/common';
import { MentorshipTelemetry } from '../shared/mentorship-telemetry.service';

/** Injection token for the list of moderation hooks. Provide an array of `MessageModerationHook`. */
export const MESSAGE_MODERATION_HOOKS = 'MENTORSHIP_MESSAGE_MODERATION_HOOKS';

/** What a hook may look at. Content is passed to the hook in memory only and must not be logged by it. */
export interface MessageModerationInput {
  threadId: string;
  senderId: string;
  recipientId: string;
  body: string;
  attachmentCount: number;
}

export type ModerationDecision =
  | { action: 'allow' }
  /** Accept the message but queue it for moderator review. */
  | { action: 'flag'; code: string }
  /** Refuse the message. The sender sees only the stable `code`. */
  | { action: 'reject'; code: string };

export interface MessageModerationHook {
  /** Short stable name, used in telemetry and as the automated reporter id. */
  readonly name: string;
  screen(
    input: MessageModerationInput,
  ): Promise<ModerationDecision> | ModerationDecision;
}

export interface ModerationOutcome {
  rejected: { hook: string; code: string } | null;
  flags: Array<{ hook: string; code: string }>;
}

const CODE = /^[a-z0-9_]{1,40}$/;

/**
 * Runs hooks in registration order. The first `reject` wins and stops the
 * run. A hook that throws or returns junk never blocks the sender (messaging
 * must not depend on a screening service being up); the message is flagged
 * `moderation_unavailable` so a human still looks at it, and the failure is
 * counted.
 */
@Injectable()
export class MessageModerationRunner {
  constructor(
    private readonly telemetry: MentorshipTelemetry,
    @Optional()
    @Inject(MESSAGE_MODERATION_HOOKS)
    private readonly hooks: MessageModerationHook[] = [],
  ) {}

  async screen(input: MessageModerationInput): Promise<ModerationOutcome> {
    const flags: ModerationOutcome['flags'] = [];
    for (const hook of this.hooks ?? []) {
      let decision: ModerationDecision;
      try {
        decision = await hook.screen(input);
      } catch {
        this.telemetry.count('mentorship_messaging_hook_errors_total', {
          hook: safeLabel(hook.name),
        });
        flags.push({ hook: hook.name, code: 'moderation_unavailable' });
        continue;
      }
      const code =
        'code' in (decision ?? {}) ? (decision as { code: string }).code : '';
      switch (decision?.action) {
        case 'allow':
          break;
        case 'flag':
          flags.push({
            hook: hook.name,
            code: CODE.test(code) ? code : 'flagged',
          });
          break;
        case 'reject':
          return {
            rejected: {
              hook: hook.name,
              code: CODE.test(code) ? code : 'policy_violation',
            },
            flags,
          };
        default:
          this.telemetry.count('mentorship_messaging_hook_errors_total', {
            hook: safeLabel(hook.name),
          });
          flags.push({ hook: hook.name, code: 'moderation_unavailable' });
      }
    }
    return { rejected: null, flags };
  }
}

function safeLabel(name: string): string {
  return (
    String(name)
      .replace(/[^a-z0-9_]/gi, '_')
      .slice(0, 40) || 'unknown'
  );
}
