import { publishRegression } from '../server/telemetry/regression.js';

export default class LangfuseReporter {
  results = new Map();

  onTestEnd(test, result) {
    if (result.status === 'skipped') return;
    const name = test.title;
    this.results.set(name, { name, passed: result.status === 'passed', durationMs: result.duration });
  }

  async onEnd() {
    try {
      if (!this.results.size) throw new Error('No browser case results were available to publish.');
      const report = await publishRegression('browser', [...this.results.values()]);
      console.log(`Published ${report.count} checks to Langfuse. ${report.name}`);
    } catch (error) {
      console.error(error.message);
      return { status: 'failed' };
    }
  }
}
