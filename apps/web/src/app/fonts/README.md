# Fontes embarcadas

Arquivos de fonte servidos pelo próprio NEXORA, e não por CDN. A razão está em
`fonts.ts`: cliente com rede fechada é cenário contratado, e cada tela aberta
não deve virar uma requisição do navegador do cliente para um terceiro.

| Arquivo                         | Família           | Licença                                 |
| ------------------------------- | ----------------- | --------------------------------------- |
| `plus-jakarta-sans-latin.woff2` | Plus Jakarta Sans | SIL OFL 1.1 — `OFL-PlusJakartaSans.txt` |
| `jetbrains-mono-latin.woff2`    | JetBrains Mono    | SIL OFL 1.1 — `OFL-JetBrainsMono.txt`   |

Ambas são **variáveis**: um arquivo cobre toda a faixa de pesos. O subconjunto é
o `latin` (`U+0000-00FF` e pontuação), que cobre a acentuação portuguesa.

A SIL OFL 1.1 permite uso comercial e redistribuição embutida em software, e
**exige** que o texto da licença acompanhe os arquivos — é por isso que os dois
`OFL-*.txt` estão versionados aqui, ao lado das fontes, e não apenas citados.

Para atualizar: baixe o subconjunto `latin` da versão nova em
`fonts.googleapis.com/css2`, substitua o `.woff2` e confira o texto da licença.
