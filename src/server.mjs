import http from 'node:http';
import { HOST, PORT } from './config.mjs';
import { handleRequest } from './routes.mjs';
import { startRelaySync } from './relayClient.mjs';

function listenOn(port) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handleRequest);
    srv.once('error', (err) => reject({ err, srv }));
    srv.listen(port, HOST, () => resolve({ srv, port: srv.address().port }));
  });
}

try {
  let res;
  try {
    res = await listenOn(PORT);
  } catch (e) {
    if (e.err?.code === 'EADDRINUSE') res = await listenOn(0);
    else throw e.err || e;
  }
  console.log(JSON.stringify({ ok: true, url: `http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${res.port}` }));
  startRelaySync();
} catch (err) {
  console.error(JSON.stringify({ ok: false, error: String(err) }));
  process.exit(1);
}
