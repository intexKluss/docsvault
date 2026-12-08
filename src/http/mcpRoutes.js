import { Router } from 'express';
import { handleChatMcpPost, handleSseGet, handleSsePost, handleStreamablePost } from '../mcp/mcpHandler.js';
import { GENERIC_ERROR_MESSAGE } from './httpError.js';

export function createMcpRouter(vaultRegistry, chatStore, chatService, mcpRateLimit) {
  var router = Router();
  router.get('/sse', mcpRateLimit, catchRouteErrors('/sse', function (req, res) {
    return handleSseGet(req, res, vaultRegistry);
  }));
  router.post('/messages', mcpRateLimit, catchRouteErrors('/messages', handleSsePost));
  router.post('/mcp', mcpRateLimit, catchRouteErrors('/mcp', function (req, res) {
    return handleStreamablePost(req, res, vaultRegistry);
  }));
  router.post('/mcp/chat/:mcpToken', catchRouteErrors('/mcp/chat', function (req, res) {
    return handleChatMcpPost(req, res, vaultRegistry, chatStore, chatService);
  }));
  router.get(['/mcp', '/mcp/chat/:mcpToken'], function (req, res) {
    res.writeHead(405).end();
  });
  router.delete(['/mcp', '/mcp/chat/:mcpToken'], function (req, res) {
    res.writeHead(405).end();
  });
  return router;
}

function catchRouteErrors(route, handler) {
  return async function (req, res) {
    try {
      await handler(req, res);
    } catch (err) {
      console.error(`[mcp] ${req.method} ${route} failed: ${err.message}`);
      if (!res.headersSent) {
        res.status(500).json({ error: GENERIC_ERROR_MESSAGE });
      }
    }
  };
}
