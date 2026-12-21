/**
 * Pacotes de segmento: o ponto de partida de um catalogo.
 *
 * Dado, e nao codigo: o pacote so CRIA categorias, atributos e valores que a
 * loja edita, renomeia e desativa depois, como se tivesse digitado. Nao ha
 * regra de segmento escondida em lugar nenhum - uma loja de artigos religiosos
 * e uma papelaria rodam o mesmo sistema, com cadastros diferentes.
 *
 * Aplicar de novo nao duplica nada: o que ja existe (sem distinguir caixa) e
 * mantido como esta, inclusive o que a loja renomeou ou desativou.
 */

export interface AtributoDoPacote {
  readonly name: string;
  readonly values: readonly string[];
}

export interface PacoteDeSegmento {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly categories: readonly string[];
  readonly attributes: readonly AtributoDoPacote[];
}

export const PACOTES: readonly PacoteDeSegmento[] = [
  {
    id: "artigos-religiosos",
    name: "Artigos religiosos",
    description:
      "Categorias de imagens, terços, Bíblias, velas e lembranças, e os atributos santo, material, tamanho, acabamento e ocasião.",
    categories: [
      "Imagens e estátuas",
      "Terços e rosários",
      "Bíblias e livros",
      "Velas",
      "Medalhas, crucifixos e correntes",
      "Quadros e oratórios",
      "Lembranças e presentes",
      "Artigos litúrgicos",
      "Decoração",
    ],
    attributes: [
      {
        name: "Santo / devoção",
        values: [
          "Nossa Senhora Aparecida",
          "Nossa Senhora de Fátima",
          "Nossa Senhora das Graças",
          "Nossa Senhora de Guadalupe",
          "Nossa Senhora do Carmo",
          "Imaculada Conceição",
          "Sagrado Coração de Jesus",
          "Jesus Misericordioso",
          "Sagrada Família",
          "Divino Espírito Santo",
          "São José",
          "São Bento",
          "São Francisco de Assis",
          "Santo Antônio",
          "São Jorge",
          "São Miguel Arcanjo",
          "Santa Rita de Cássia",
          "Santa Terezinha",
          "Santa Luzia",
          "São Judas Tadeu",
          "Anjo da Guarda",
        ],
      },
      {
        name: "Material",
        values: [
          "Resina",
          "Gesso",
          "Madeira",
          "Porcelana",
          "Metal",
          "Prata 925",
          "Folheado a ouro",
          "Aço inoxidável",
          "Cristal",
          "Vidro",
          "Cera",
          "Tecido",
          "Papel",
        ],
      },
      {
        name: "Tamanho",
        values: ["10 cm", "15 cm", "20 cm", "30 cm", "40 cm", "50 cm", "60 cm"],
      },
      {
        name: "Acabamento",
        values: ["Pintado à mão", "Envelhecido", "Dourado", "Prateado", "Natural", "Colorido"],
      },
      {
        name: "Ocasião",
        values: ["Batizado", "Primeira Eucaristia", "Crisma", "Casamento", "Natal", "Páscoa"],
      },
    ],
  },
];

export function pacotePorId(id: string): PacoteDeSegmento | undefined {
  return PACOTES.find((p) => p.id === id);
}
