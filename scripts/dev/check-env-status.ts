import dotenv from 'dotenv';
dotenv.config();

const check = (name: string) =>
  process.env[name] && process.env[name]!.trim().length > 0 ? 'set' : 'not set';

console.log('AI_ASSISTANT_ENABLED:', check('AI_ASSISTANT_ENABLED'));
console.log('LLM_API_KEY:', check('LLM_API_KEY'));
console.log('LLM_BASE_URL:', check('LLM_BASE_URL'));
console.log('LLM_MODEL:', check('LLM_MODEL'));
console.log('ADMIN_API_KEY:', check('ADMIN_API_KEY'));
