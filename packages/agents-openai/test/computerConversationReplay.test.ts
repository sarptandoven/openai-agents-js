import { describe, expect, it } from 'vitest';
import OpenAI from 'openai';
import {
  Agent,
  Runner,
  computerTool,
  type Computer,
} from '@openai/agents-core';
import { OpenAIProvider } from '../src/openaiProvider';
import { OpenAIConversationsSession } from '../src';

const computer: Computer = {
  environment: 'browser',
  dimensions: [1024, 768],
  screenshot: async () => 'aW1n',
  click: async () => {},
  doubleClick: async () => {},
  drag: async () => {},
  keypress: async () => {},
  move: async () => {},
  scroll: async () => {},
  type: async () => {},
  wait: async () => {},
};

function assistantMessage(id: string, text: string) {
  return {
    type: 'message',
    id,
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }],
  };
}

describe('Conversations session computer history', () => {
  it('replays a stored screenshot with its computer call', async () => {
    const outputs = [
      [
        {
          type: 'computer_call',
          id: 'cu_1',
          call_id: 'call_cu_1',
          status: 'completed',
          action: { type: 'click', x: 10, y: 20, button: 'left' },
          pending_safety_checks: [],
        },
      ],
      [assistantMessage('msg_1', 'Clicked.')],
      [assistantMessage('msg_2', 'Done.')],
    ];
    const responseBodies: Record<string, any>[] = [];
    const stored: Record<string, any>[] = [];
    // Capture real wire conversion for both the Responses and Conversations APIs.
    const client = new OpenAI({
      apiKey: 'test-key',
      fetch: async (url, init) => {
        const { pathname } = new URL(String(url));
        if (pathname.endsWith('/responses')) {
          responseBodies.push(JSON.parse(init!.body as string));
          return Response.json({
            id: `resp_${responseBodies.length}`,
            object: 'response',
            status: 'completed',
            output: outputs[responseBodies.length - 1],
            usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
          });
        }
        if (init?.method === 'POST') {
          const { items } = JSON.parse(init.body as string);
          for (const item of items) {
            // The Conversations API assigns IDs and statuses to stored items.
            stored.push(
              item.role === 'user'
                ? {
                    type: 'message',
                    role: 'user',
                    status: 'completed',
                    content: [{ type: 'input_text', text: item.content }],
                    id: `item_${stored.length}`,
                  }
                : {
                    status: 'completed',
                    ...item,
                    id: item.id ?? `item_${stored.length}`,
                  },
            );
          }
          return Response.json({ object: 'list', data: [], has_more: false });
        }
        return Response.json({
          object: 'list',
          data: stored,
          has_more: false,
        });
      },
    });
    const session = new OpenAIConversationsSession({
      conversationId: 'conv_1',
      client,
    });
    const runner = new Runner({
      modelProvider: new OpenAIProvider({ openAIClient: client }),
      tracingDisabled: true,
    });
    const agent = new Agent({
      name: 'Computer replay',
      model: 'gpt-5',
      tools: [computerTool({ computer })],
    });

    await runner.run(agent, 'Click the button.', { session });
    const history = await session.getItems();
    expect(history[2]).toMatchObject({
      type: 'computer_call_result',
      callId: 'call_cu_1',
      output: {
        type: 'computer_screenshot',
        data: 'data:image/png;base64,aW1n',
      },
    });

    const next = await runner.run(agent, 'Anything else?', { session });
    expect(next.finalOutput).toBe('Done.');
    const nextInput = responseBodies[2].input as Record<string, any>[];
    expect(
      nextInput
        .filter((item) => item.type?.startsWith('computer_call'))
        .map(({ type, call_id }) => ({ type, call_id })),
    ).toEqual([
      { type: 'computer_call', call_id: 'call_cu_1' },
      { type: 'computer_call_output', call_id: 'call_cu_1' },
    ]);
    expect(nextInput).toContainEqual(
      expect.objectContaining({
        type: 'computer_call_output',
        output: {
          type: 'computer_screenshot',
          image_url: 'data:image/png;base64,aW1n',
        },
      }),
    );
  });
});
