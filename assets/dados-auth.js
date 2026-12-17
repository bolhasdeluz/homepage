// Leitura protegida da Tesouraria (/api/dados).
//
// As listas com nome, valor pago e e-mail de cada pessoa (lancamentos,
// ag_pgtos, ag_pessoas, caixa, vinculo_membros) só saem do servidor pra quem
// está logada (ver functions/api/dados.js). Este arquivo coloca o login em
// toda leitura (GET) de /api/dados feita pela página, sem precisar mexer em
// cada fetch espalhado pelo código:
//   1) espera o Firebase dizer se tem alguém logado (a página chama
//      window._blAuthDadosPronto() no onAuthStateChanged), com um limite de
//      10s pro caso de o módulo do Firebase não carregar;
//   2) manda o ID token atual (window._blTokenParaDados, definido pela página)
//      no header Authorization, e os cabeçalhos de admin da página
//      (cabecalhosAdmin, que pode ter a senha de admin) quando existirem.
// Precisa ser carregado no <head>, antes de qualquer outro script da página.
(function () {
  var resolver;
  var pronto = new Promise(function (r) { resolver = r; });
  setTimeout(function () { resolver(); }, 10000);
  window._blAuthDadosPronto = function () { resolver(); };

  var fetchOriginal = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var metodo = ((init && init.method) || (input && typeof input !== 'string' && input.method) || 'GET').toUpperCase();
    var ehDados = url.indexOf('/api/dados') === 0 || url.indexOf(location.origin + '/api/dados') === 0;
    if (!ehDados || metodo !== 'GET' || typeof input !== 'string') return fetchOriginal(input, init);

    return pronto
      .then(function () {
        var obter = window._blTokenParaDados;
        return obter ? Promise.resolve(obter()).catch(function () { return ''; }) : '';
      })
      .then(function (token) {
        var opts = Object.assign({}, init || {});
        var h = new Headers(opts.headers || {});
        if (typeof window.cabecalhosAdmin === 'function') {
          var extra = window.cabecalhosAdmin({}) || {};
          Object.keys(extra).forEach(function (k) { if (!h.has(k)) h.set(k, extra[k]); });
        }
        if (token) h.set('Authorization', 'Bearer ' + token);
        opts.headers = h;
        return fetchOriginal(input, opts);
      });
  };
})();
