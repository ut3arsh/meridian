import { createApp } from '../../src/app.js';
import { exec } from 'child_process';

const app = createApp();
const server = app.listen(3001, () => {
  exec(
    'curl.exe -sI -H "Accept-Encoding: gzip, br" http://localhost:3001/console/assets/index-CMWfkT2p.js',
    (_err1, stdout1) => {
      console.log('=== CURL -sI HEAD HEADERS ===');
      console.log(stdout1);
      exec(
        'curl.exe -s -D - -o NUL -H "Accept-Encoding: gzip, br" http://localhost:3001/console/assets/index-CMWfkT2p.js',
        (_err2, stdout2) => {
          console.log('=== CURL -s -D (GET) HEADERS ===');
          console.log(stdout2);
          server.close(() => process.exit(0));
        }
      );
    }
  );
});
