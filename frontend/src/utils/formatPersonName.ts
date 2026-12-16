const LOWERCASE_PARTICLES = new Set(["de", "da", "do", "das", "dos", "e"]);

function capitalizeNamePart(part: string) {
  const characters = Array.from(part.toLocaleLowerCase("pt-BR"));
  if (characters.length === 0) return "";
  return `${characters[0].toLocaleUpperCase("pt-BR")}${characters.slice(1).join("")}`;
}

function capitalizeCompoundName(word: string) {
  return word
    .split(/([-'’])/u)
    .map((part) => part === "-" || part === "'" || part === "’" ? part : capitalizeNamePart(part))
    .join("");
}

export function formatPersonName(value: string | null | undefined) {
  if (typeof value !== "string") return "";

  const words = value.trim().split(/\s+/u).filter(Boolean);
  return words
    .map((word, index) => {
      const lowercaseWord = word.toLocaleLowerCase("pt-BR");
      if (index > 0 && LOWERCASE_PARTICLES.has(lowercaseWord)) return lowercaseWord;
      return capitalizeCompoundName(word);
    })
    .join(" ");
}
