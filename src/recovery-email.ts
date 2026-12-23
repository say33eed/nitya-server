export function recoveryConfigured(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    env.GMAIL_CLIENT_ID &&
    env.GMAIL_CLIENT_SECRET &&
    env.GMAIL_REFRESH_TOKEN &&
    env.GMAIL_SENDER_EMAIL,
  );
}

export async function sendRecoveryEmail(
  env: NodeJS.ProcessEnv,
  recipient: string,
  resetUrl: string,
): Promise<void> {
  const sender = env.GMAIL_SENDER_EMAIL || '';
  const name = env.GMAIL_SENDER_NAME || 'nitya';
  if (!recoveryConfigured(env) || /[\r\n]/.test(sender + recipient + name)) {
    throw new Error('Invalid recovery email configuration.');
  }
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GMAIL_CLIENT_ID || '',
      client_secret: env.GMAIL_CLIENT_SECRET || '',
      refresh_token: env.GMAIL_REFRESH_TOKEN || '',
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!tokenResponse.ok) throw new Error('Mail authorization failed.');
  const token = (await tokenResponse.json()) as { access_token?: string };
  if (!token.access_token) throw new Error('Mail authorization failed.');
  const body = [
    'Reset your nitya password',
    '',
    'We received a request to reset your password. Open the link below to choose a new password:',
    '',
    resetUrl,
    '',
    'This link expires in 30 minutes and can only be used once.',
    'If you did not request this, you can ignore this email.',
    '',
    'nitya — Everyday needs, simplified.',
  ].join('\r\n');
  const message = [
    `From: =?UTF-8?B?${Buffer.from(name).toString('base64')}?= <${sender}>`,
    `To: ${recipient}`,
    'Subject: Reset your nitya password',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(body)
      .toString('base64')
      .match(/.{1,76}/g)
      ?.join('\r\n') || '',
  ].join('\r\n');
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: Buffer.from(message).toString('base64url') }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Mail delivery failed.');
}
