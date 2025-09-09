import { createServer } from 'http';
import { WebSocketServer } from 'ws';

// Create HTTP server
const server = createServer();

// Attach WebSocket server to HTTP server
const wss = new WebSocketServer({ server });

// Listen for new connections
wss.on('connection', (ws) => {
  console.log('New client connected');

  // Handle messages from this client
  ws.on('message', (data) => {
    // Process incoming message
    console.log(`Received: ${data}`);
  });

  // Handle client disconnect
  ws.on('close', () => {
    console.log('Client disconnected');
  });
});

server.listen(3000, () => {
  console.log('Server running at http://localhost:3005');
});
