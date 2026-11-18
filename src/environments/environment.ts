export const environment = {
  production: false,
  /**
   * Preencha com as chaves do projeto Supabase (Settings → API).
   * A anon/publishable key é pública por design: a proteção real vem das políticas RLS.
   * A `sb_secret_…` / service role nunca entra aqui — ela ignora a RLS.
   * Alternativa (e padrão): informe a chave na tela Conexão, que grava no navegador.
   */
  supabase: {
    url: 'https://gjmtagmgajtpyhbgsyim.supabase.co',
    anonKey: '',
  },
};
