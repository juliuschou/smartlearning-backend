import { ConfigService } from '@nestjs/config';
import { AuthConfig } from './auth.config';

function createConfig(values: Record<string, string | undefined>): AuthConfig {
  const config = {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
  return new AuthConfig(config);
}

describe('AuthConfig', () => {
  // 來源清單只接受完整網址；不明確的設定應採取拒絕而不是放寬。
  it('parses an exact comma-separated Origin allowlist', () => {
    const config = createConfig({
      CORS_ORIGIN: 'https://app.example.test,http://localhost:3000',
    });

    expect([...config.allowedOrigins]).toEqual([
      'https://app.example.test',
      'http://localhost:3000',
    ]);
  });

  it('fails closed for a wildcard or a non-origin URL', () => {
    expect(() => createConfig({ CORS_ORIGIN: '*' }).allowedOrigins).toThrow();
    expect(
      () =>
        createConfig({ CORS_ORIGIN: 'https://app.example.test/path' })
          .allowedOrigins,
    ).toThrow();
  });

  it('requires PUBLIC_APP_URL to be an HTTP(S) base URL without credentials or path', () => {
    expect(() => createConfig({}).publicAppUrl).toThrow(
      'PUBLIC_APP_URL must be configured.',
    );

    const invalidValues = [
      'javascript:alert(1)',
      'https://user:secret@app.example.test',
      'https://app.example.test/join',
      'https://app.example.test?',
    ];
    for (const PUBLIC_APP_URL of invalidValues) {
      expect(() => createConfig({ PUBLIC_APP_URL }).publicAppUrl).toThrow(
        'PUBLIC_APP_URL must be a valid HTTP(S) base URL.',
      );
    }
  });

  it('returns a valid PUBLIC_APP_URL base URL', () => {
    expect(
      createConfig({ PUBLIC_APP_URL: 'https://app.example.test' }).publicAppUrl,
    ).toBe('https://app.example.test');
  });

  it('does not allow insecure session cookies in production', () => {
    const config = createConfig({ NODE_ENV: 'production' });
    expect(config.sessionCookieSecure).toBe(true);
    expect(config.sessionCookieName).toBe('sl_session');
  });

  it('rejects placeholder or too-short cookie signing secrets', () => {
    expect(
      () =>
        createConfig({
          COOKIE_SECRET: 'replace-with-a-long-but-placeholder-secret',
        }).cookieSigningSecret,
    ).toThrow();
    expect(
      () => createConfig({ COOKIE_SECRET: 'short' }).cookieSigningSecret,
    ).toThrow();
  });

  it('rejects environment session durations that conflict with M01', () => {
    const config = createConfig({ SESSION_ABSOLUTE_MS: '28800000' });
    expect(() => config.assertSessionDurations()).toThrow();
  });
});
