/**
 * Rastreador de Objetos dos Correios com Notificações WhatsApp
 *
 * Como usar:
 * 1. Configure as variáveis de ambiente (ou edite diretamente):
 *    - WHATSAPP_API_URL   : URL base da Evolution API (ex: http://localhost:8080)
 *    - WHATSAPP_API_KEY   : API Key da Evolution API
 *    - WHATSAPP_INSTANCE  : Nome da instância do WhatsApp
 *    - WHATSAPP_PHONE     : Número do destinatário (ex: 5511999999999)
 *    - TRACK_INTERVAL_MIN : Intervalo de verificação em minutos (padrão: 60)
 *
 * 2. Adicione rastreamentos via API REST ou diretamente no código
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

// ─────────────────────────────────────────────
// Configuração
// ─────────────────────────────────────────────
const CONFIG = {
  whatsapp: {
    apiUrl:   process.env.WHATSAPP_API_URL  || 'http://localhost:8080',
    apiKey:   process.env.WHATSAPP_API_KEY  || 'sua-api-key-aqui',
    instance: process.env.WHATSAPP_INSTANCE || 'minha-instancia',
    phone:    process.env.WHATSAPP_PHONE    || '5511999999999', // número sem + ou espaços
  },
  intervalMinutes: parseInt(process.env.TRACK_INTERVAL_MIN || '60', 10),
  storageFile: path.join(__dirname, 'rastreamentos.json'),
};

// ─────────────────────────────────────────────
// Persistência em arquivo JSON
// ─────────────────────────────────────────────
function carregarRastreamentos() {
  try {
    if (fs.existsSync(CONFIG.storageFile)) {
      return JSON.parse(fs.readFileSync(CONFIG.storageFile, 'utf8'));
    }
  } catch (e) {
    console.error('[tracker] Erro ao carregar rastreamentos:', e.message);
  }
  return {};
}

function salvarRastreamentos(dados) {
  try {
    fs.writeFileSync(CONFIG.storageFile, JSON.stringify(dados, null, 2), 'utf8');
  } catch (e) {
    console.error('[tracker] Erro ao salvar rastreamentos:', e.message);
  }
}

// Estrutura em memória: { "AA123456789BR": { apelido, telefone, ultimoEvento, adicionadoEm } }
let rastreamentos = carregarRastreamentos();

// ─────────────────────────────────────────────
// Consulta à API dos Correios
// ─────────────────────────────────────────────

/**
 * Busca eventos de rastreamento no endpoint público dos Correios.
 * Retorna array de eventos ou lança erro.
 */
function consultarCorreios(codigo) {
  return new Promise((resolve, reject) => {
    const url = `https://proxyapp.correios.com.br/v1/sro-rastro/${codigo}`;
    const options = {
      headers: {
        'User-Agent': 'Dart/2.19 (dart:io)',
        'Accept': 'application/json',
      },
    };

    https.get(url, options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode}: ${body}`));
          return;
        }
        try {
          const json = JSON.parse(body);
          // Estrutura: { objeto: [{ evento: [...] }] }
          const objeto = json?.objeto?.[0];
          if (!objeto) {
            reject(new Error('Código não encontrado'));
            return;
          }
          if (objeto.categoria === 'ERRO') {
            reject(new Error(objeto.evento?.[0]?.descricao || 'Código inválido'));
            return;
          }
          resolve(objeto.evento || []);
        } catch (e) {
          reject(new Error('Resposta inesperada dos Correios'));
        }
      });
    }).on('error', reject);
  });
}

// ─────────────────────────────────────────────
// Notificações WhatsApp via Evolution API
// ─────────────────────────────────────────────

/**
 * Envia mensagem de texto via Evolution API.
 * Docs: https://doc.evolution-api.com
 */
function enviarWhatsApp(telefone, mensagem) {
  return new Promise((resolve, reject) => {
    const { apiUrl, apiKey, instance } = CONFIG.whatsapp;
    const body = JSON.stringify({ number: telefone, text: mensagem });
    const urlParsed = new URL(`${apiUrl}/message/sendText/${instance}`);

    const options = {
      hostname: urlParsed.hostname,
      port: urlParsed.port || (urlParsed.protocol === 'https:' ? 443 : 80),
      path: urlParsed.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'apikey': apiKey,
      },
    };

    const lib = urlParsed.protocol === 'https:' ? https : http;
    const req = lib.request(options, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          console.log(`[whatsapp] Mensagem enviada para ${telefone}`);
          resolve(JSON.parse(data));
        } else {
          reject(new Error(`WhatsApp API retornou ${res.statusCode}: ${data}`));
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

/** Formata evento dos Correios em mensagem legível */
function formatarEvento(codigo, apelido, evento) {
  const descricao = evento.descricao || 'Sem descrição';
  const data = evento.dtHrCriado
    ? new Date(evento.dtHrCriado).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
    : 'Data desconhecida';
  const local =
    evento.unidade?.endereco
      ? `${evento.unidade.endereco.cidade || ''} - ${evento.unidade.endereco.uf || ''}`.trim()
      : '';

  const linhas = [
    `📦 *Rastreamento dos Correios*`,
    ``,
    `*${apelido ? apelido + ' (' + codigo + ')' : codigo}*`,
    `📋 Status: ${descricao}`,
    `📅 Data: ${data}`,
  ];
  if (local) linhas.push(`📍 Local: ${local}`);
  if (evento.detalhe) linhas.push(`ℹ️ Detalhe: ${evento.detalhe}`);

  return linhas.join('\n');
}

// ─────────────────────────────────────────────
// Lógica principal de rastreamento
// ─────────────────────────────────────────────

async function verificarCodigo(codigo) {
  const info = rastreamentos[codigo];
  if (!info) return;

  console.log(`[tracker] Verificando ${codigo}...`);
  try {
    const eventos = await consultarCorreios(codigo);
    if (!eventos.length) return;

    const maisRecente = eventos[0]; // primeiro = mais recente
    const chaveEvento = `${maisRecente.dtHrCriado}|${maisRecente.descricao}`;

    if (chaveEvento !== info.ultimoEvento) {
      // Houve atualização — notifica
      info.ultimoEvento = chaveEvento;
      info.ultimaConsulta = new Date().toISOString();
      salvarRastreamentos(rastreamentos);

      const telefone = info.telefone || CONFIG.whatsapp.phone;
      const mensagem = formatarEvento(codigo, info.apelido, maisRecente);

      await enviarWhatsApp(telefone, mensagem);
      console.log(`[tracker] Nova atualização para ${codigo}: ${maisRecente.descricao}`);
    } else {
      console.log(`[tracker] Sem novidades para ${codigo}`);
    }
  } catch (e) {
    console.error(`[tracker] Erro ao verificar ${codigo}:`, e.message);
  }
}

async function verificarTodos() {
  const codigos = Object.keys(rastreamentos);
  if (!codigos.length) {
    console.log('[tracker] Nenhum rastreamento ativo.');
    return;
  }
  for (const codigo of codigos) {
    await verificarCodigo(codigo);
  }
}

// ─────────────────────────────────────────────
// API pública do módulo
// ─────────────────────────────────────────────

/**
 * Adiciona um objeto para rastreamento.
 * @param {string} codigo  - Código de rastreamento (ex: AA123456789BR)
 * @param {object} opcoes  - { apelido, telefone }
 */
function adicionarRastreamento(codigo, opcoes = {}) {
  codigo = codigo.toUpperCase().replace(/\s/g, '');
  if (rastreamentos[codigo]) {
    return { sucesso: false, mensagem: 'Código já está sendo rastreado.' };
  }
  rastreamentos[codigo] = {
    apelido: opcoes.apelido || '',
    telefone: opcoes.telefone || CONFIG.whatsapp.phone,
    ultimoEvento: null,
    adicionadoEm: new Date().toISOString(),
    ultimaConsulta: null,
  };
  salvarRastreamentos(rastreamentos);
  console.log(`[tracker] Adicionado: ${codigo}`);
  // Verificar imediatamente ao adicionar
  verificarCodigo(codigo).catch(() => {});
  return { sucesso: true, mensagem: `Rastreamento de ${codigo} iniciado.` };
}

/**
 * Remove um código do rastreamento.
 */
function removerRastreamento(codigo) {
  codigo = codigo.toUpperCase();
  if (!rastreamentos[codigo]) {
    return { sucesso: false, mensagem: 'Código não encontrado.' };
  }
  delete rastreamentos[codigo];
  salvarRastreamentos(rastreamentos);
  console.log(`[tracker] Removido: ${codigo}`);
  return { sucesso: true, mensagem: `Rastreamento de ${codigo} encerrado.` };
}

/**
 * Consulta status atual de um código (sem notificar).
 */
async function consultarStatus(codigo) {
  codigo = codigo.toUpperCase();
  const eventos = await consultarCorreios(codigo);
  return eventos;
}

/**
 * Lista todos os rastreamentos ativos.
 */
function listarRastreamentos() {
  return Object.entries(rastreamentos).map(([codigo, info]) => ({ codigo, ...info }));
}

// ─────────────────────────────────────────────
// Inicialização do intervalo de polling
// ─────────────────────────────────────────────
let intervalo = null;

function iniciar() {
  if (intervalo) return;
  const ms = CONFIG.intervalMinutes * 60 * 1000;
  console.log(`[tracker] Iniciado. Verificação a cada ${CONFIG.intervalMinutes} minuto(s).`);
  verificarTodos(); // executar imediatamente ao iniciar
  intervalo = setInterval(verificarTodos, ms);
}

function parar() {
  if (intervalo) {
    clearInterval(intervalo);
    intervalo = null;
    console.log('[tracker] Parado.');
  }
}

module.exports = {
  iniciar,
  parar,
  adicionarRastreamento,
  removerRastreamento,
  consultarStatus,
  listarRastreamentos,
  enviarWhatsApp,
  CONFIG,
};
