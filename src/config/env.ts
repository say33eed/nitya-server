import { z } from 'zod';

const schema = z.object({
  PORT: z.string().regex(/^\d+$/).default('4000').transform(Number).pipe(z.int().min(1).max(65535)),
  HOST: z.union([z.ipv4(), z.ipv6(), z.literal('localhost')]).default('127.0.0.1'),
});

export function readEnv(env: NodeJS.ProcessEnv) {
  if (env.RENDER && env.HOST !== '0.0.0.0') {
    throw new Error('Render requires HOST=0.0.0.0');
  }
  if (env.NODE_ENV === 'production' && !env.HOST) {
    throw new Error('Production requires explicit HOST');
  }
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(`Invalid environment settings: ${fields.join(', ')}`);
  }
  return parsed.data;
}
