// Instalar dependências: npm install express ws body-parser
console.log('Iniciando servidor WebSocket...');

const express = require('express');
const WebSocket = require('ws');
const bodyParser = require('body-parser');

const app = express();
const port = process.env.PORT || 3000;

// Servir arquivos estáticos
app.use(express.static('.'));

// Para parsing JSON no webhook HTTP
app.use(bodyParser.json());

// Criar servidor HTTP
const server = app.listen(port, () => {
  console.log(`Servidor rodando na porta ${port}`);
});

// Criar servidor WebSocket
const wss = new WebSocket.Server({ server });

// Guardar conexões por sessionId
const clients = new Map();

// Quando cliente conectar via websocket
wss.on('connection', (ws, req) => {
  // Receber ID de sessão via query param (exemplo: ws://localhost:3000?sessionId=123)
  const params = new URLSearchParams(req.url.replace('/?', ''));
  const sessionId = params.get('sessionId');
  if (!sessionId) {
    ws.close(1008, 'Session ID obrigatório');
    return;
  }
  clients.set(sessionId, ws);

  ws.on('message', (message) => {
    console.log(`Mensagem recebida do cliente ${sessionId}: ${message}`);

    // Enviar mensagem para webhook (simulado aqui como função)
    enviarParaWebhook(sessionId, message);
  });

  ws.on('close', () => {
    console.log(`Conexão fechada: ${sessionId}`);
    clients.delete(sessionId);
  });
});

// Webhook HTTP para receber respostas do atendimento humano
app.post('/webhook', (req, res) => {
  const { sessionId, resposta } = req.body;
  console.log(`Resposta webhook para sessão ${sessionId}: ${resposta}`);

  // Enviar mensagem para cliente WebSocket correspondente
  const ws = clients.get(sessionId);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(resposta);
  }

  res.status(200).send('Mensagem enviada para cliente');
});

// Função simulada para enviar mensagem para webhook real
function enviarParaWebhook(sessionId, mensagem) {
  console.log(`Simulando envio para webhook -> sessão: ${sessionId}, mensagem: ${mensagem}`);
  // Aqui você faria uma requisição HTTP para seu webhook real
  // Exemplo com fetch ou axios para enviar mensagem e sessionId
}
