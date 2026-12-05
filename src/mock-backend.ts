import type { AgentBackend, MockTurnResult } from './core.ts';

export class MockBackend implements AgentBackend {
  private readonly result: MockTurnResult;
  constructor(result: MockTurnResult = { status: 'completed', text: 'MOCK_OK' }) { this.result = result; }
  async run(_prompt: string, emit: (type: string, payload: Record<string, unknown>) => void): Promise<MockTurnResult> {
    emit('mock.started', {});
    await Promise.resolve();
    emit('mock.completed', { status: this.result.status });
    return this.result;
  }
}
