import { execSync } from 'child_process';
import dotenv from 'dotenv';
import path from 'path';

export default function setup(): void {
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
  const testDbUrl = process.env.TEST_DATABASE_URL;

  if (!testDbUrl) {
    throw new Error('Refusing to run tests: TEST_DATABASE_URL is not set.');
  }

  const dbName = testDbUrl.split('?')[0].split('/').pop();
  if (!dbName || !dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to run tests: TEST_DATABASE_URL database name must end in '_test' (got: "${dbName}")`
    );
  }

  console.log(`Applying migrations to test database: ${dbName}...`);
  execSync('npx prisma migrate deploy', {
    env: {
      ...process.env,
      DATABASE_URL: testDbUrl,
    },
    stdio: 'inherit',
  });
  console.log('Test database migrations applied successfully.');
}
