/**
 * The colours of code: comments, strings, numbers, words of the language and names of things. It reads
 * line by line and only knows how each language writes those, which is enough to find one's way in a
 * change and costs nothing to load. What it does not know is left as it is.
 */
export type Kind = "comment" | "string" | "number" | "keyword" | "name";
export interface Token {
  text: string;
  kind: Kind | null;
}
/** What was left open at the end of a line, or nothing. */
export type Open = string;

interface Language {
  rules: RegExp;
  /** What can go on over several lines: how it ends, and what it is. */
  long: Record<string, { end: string; kind: Kind; escapes?: boolean }>;
  words?: ReadonlySet<string>;
  /** Its words are the same in capitals. */
  loose?: boolean;
  /** A `/` may begin a regular expression. */
  slash?: boolean;
}

const set = (text: string) => new Set(text.split(/\s+/));
const NUMBER = String.raw`(?<number>\b(?:0[xob][\da-f_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:e[+-]?\d+)?)[a-z%]*)`;
const WORD = String.raw`(?<word>[\p{L}_$@][\p{L}\p{N}_$]*)`;
const DOUBLE = String.raw`"(?:\\.|[^"\\])*(?:"|$)`;
const SINGLE = String.raw`'(?:\\.|[^'\\])*(?:'|$)`;
const make = (parts: { long?: string; comment?: string; string?: string; name?: string; words?: boolean }, flags = "") =>
  new RegExp(
    [
      parts.long && `(?<long>${parts.long})`,
      parts.comment && `(?<comment>${parts.comment})`,
      parts.name && `(?<name>${parts.name})`,
      parts.string && `(?<string>${parts.string})`,
      parts.words !== false && WORD,
      NUMBER,
      String.raw`(?<slash>\/)`,
    ].filter(Boolean).join("|"),
    `giu${flags}`,
  );

const BLOCK = { "/*": { end: "*/", kind: "comment" } } as const;
const TICK = { "`": { end: "`", kind: "string", escapes: true } } as const;
const TRIPLE = { '"""': { end: '"""', kind: "string" } } as const;
const C = String.raw`\/\*`;
const LINE = String.raw`\/\/.*`;

const SHARED = "break case catch class const continue default do else enum extends false finally for if import in instanceof interface new null private protected public return static super switch this throw true try void while";
const JS: Language = {
  rules: make({ long: `${C}|\``, comment: LINE, string: `${DOUBLE}|${SINGLE}` }), long: { ...BLOCK, ...TICK }, slash: true,
  words: set(`${SHARED} abstract any as async await boolean declare debugger delete export from function get implements is keyof let namespace never number of readonly satisfies set string symbol type typeof undefined unknown var with yield`),
};
const c = (words: string, extra: { long?: string; string?: string; more?: Language["long"] } = {}): Language => ({
  rules: make({ long: [C, extra.long].filter(Boolean).join("|"), comment: LINE, string: extra.string ?? `${DOUBLE}|${SINGLE}` }),
  long: { ...BLOCK, ...extra.more }, words: set(words),
});
const JAVA = c(`${SHARED} abstract assert boolean byte char double final float goto implements int long native package record sealed short strictfp synchronized throws transient var volatile yield permits`, { long: '"""', more: TRIPLE });
const KOTLIN = c(`${SHARED} abstract actual annotation as by companion constructor crossinline data dynamic expect external fun get infix init inline inner internal is it lateinit let noinline object open operator out override package reified sealed set suspend tailrec typealias val var vararg when where`, { long: '"""', more: TRIPLE });
const SWIFT = c(`${SHARED} actor any as associatedtype async await convenience defer deinit didSet dynamic extension fallthrough fileprivate final func get guard indirect infix init inout internal is lazy let mutating nil nonisolated open operator optional override protocol repeat required rethrows self Self set some struct subscript throws typealias unowned var weak where willSet`, { long: '"""', string: DOUBLE, more: TRIPLE });
const CPP = c(`${SHARED} alignas alignof asm auto bool char constexpr consteval constinit co_await co_return co_yield concept decltype delete double explicit export extern float friend goto inline int long mutable namespace noexcept nullptr operator override register requires short signed sizeof struct template typedef typeid typename union unsigned using virtual volatile wchar_t include define ifdef ifndef endif pragma id nil self`);
const CSHARP = c(`${SHARED} abstract as async await base bool byte char checked decimal delegate double event explicit extern fixed float foreach get goto implicit init int internal is lock long namespace nameof object operator out override params partial readonly record ref required sbyte sealed set short sizeof stackalloc string struct typeof uint ulong unchecked unsafe ushort using value var virtual volatile when where yield`);
const GO = c("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil iota any bool byte error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr make new len cap append", { long: "`", more: { "`": { end: "`", kind: "string" } } });
const RUST = c("as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type union unsafe use where while bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize String Vec Option Result Some None Ok Err", { string: String.raw`${DOUBLE}|'(?:\\[^']+|[^\\'])'` });
const PHP: Language = {
  rules: make({ long: C, comment: `${LINE}|#(?!\\[).*`, string: `${DOUBLE}|${SINGLE}` }), long: BLOCK, loose: true,
  words: set(`${SHARED} abstract and array as bool callable clone declare echo elseif empty endfor endforeach endif endswitch endwhile exit extension final float fn foreach function global goto implements include include_once insteadof int isset iterable list match mixed namespace or parent print readonly require require_once self string trait unset use var xor yield`),
};
const hash = (words: string, extra: { long?: string; more?: Language["long"]; name?: string; string?: string; loose?: boolean } = {}): Language => ({
  rules: make({ long: extra.long, comment: String.raw`#.*`, name: extra.name, string: extra.string ?? `${DOUBLE}|${SINGLE}` }), long: extra.more ?? {}, words: set(words), loose: extra.loose,
});
const PYTHON = hash("and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return self True try while with yield", {
  long: `"""|'''`, more: { ...TRIPLE, "'''": { end: "'''", kind: "string" } },
});
const RUBY = hash("alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_accessor attr_reader private public protected");
const SHELL = hash("if then else elif fi for while until do done case esac function in select return exit export local readonly declare unset set shift source alias trap eval exec test true false");
const YAML = hash("true false null yes no on off", { name: String.raw`[^\s#:'"{}[\],&*!|>%@-][^#:]*(?=:(?:\s|$))`, loose: true });
const TOML = hash("true false inf nan", { name: String.raw`^\s*\[+[^\]]*\]+|^\s*[\w.-]+(?=\s*=)` });
const INI: Language = { rules: make({ comment: String.raw`^\s*[#;].*`, name: String.raw`^\s*\[[^\]]*\]|^\s*[^=:\s][^=:]*(?=\s*[=:])`, words: false }), long: {} };
const DOCKER = hash("FROM RUN CMD LABEL EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD STOPSIGNAL HEALTHCHECK SHELL AS");
const MAKE = hash("ifeq ifneq ifdef ifndef else endif include define endef export override", { name: String.raw`^[\w./%-]+(?=\s*:(?!=))|^[\w.-]+(?=\s*[:?+]?=)` });
const TERRAFORM: Language = { ...hash("resource data variable output provider module terraform locals true false null for in if", { long: C, more: BLOCK, name: String.raw`^\s*[\w-]+(?=\s*=)` }) };
const SQL: Language = {
  rules: make({ long: C, comment: String.raw`--.*`, string: String.raw`'(?:''|[^'])*(?:'|$)|${DOUBLE}` }), long: BLOCK, loose: true,
  words: set("add all alter and any as asc begin between by case cast check column commit constraint create cross cube current database default delete desc describe distinct drop else end escape except exec execute exists explain false fetch filter first for foreign from full function grant group grouping having if in index inner insert intersect into is join key last lateral left like limit live materialized merge natural not null nulls offset on or order outer over partition primary procedure qualify references refresh replace returning right rollback row rows select set some streaming table tblproperties temp temporary then to top trigger true truncate union unique update use using values view when where window with bigint boolean char date decimal double float int integer interval numeric smallint string text timestamp varchar"),
};
const CSS: Language = {
  rules: make({ long: C, comment: String.raw`(?:^|\s)\/\/.*`, name: String.raw`--[\w-]+|[\w-]+(?=\s*:(?:\s|$))`, string: String.raw`${DOUBLE}|${SINGLE}|#[\da-f]{3,8}\b`, words: false }), long: BLOCK,
};
const MARKUP: Language = {
  rules: new RegExp(String.raw`(?<long><!--)|(?<keyword><\/?[\w:.-]*|\/?>|\?>|<\?[\w-]*)|(?<name>[@:#\w.-]+(?==["'{]))|(?<string>(?:"[^"]*(?:"|$)|'[^']*(?:'|$)))|(?<word>&\w+;)`, "giu"),
  long: { "<!--": { end: "-->", kind: "comment" } },
};
const JSON_: Language = { rules: make({ long: C, comment: LINE, name: String.raw`"(?:\\.|[^"\\])*"(?=\s*:)`, string: DOUBLE }), long: BLOCK, words: set("true false null") };
const MARKDOWN: Language = {
  rules: /(?<long>^ {0,3}```.*$)|(?<keyword>^ {0,3}#{1,6} .*$)|(?<name>^\s*(?:[-*+]|\d+\.)(?= )|^\s*>+|\]\([^)\s]*\))|(?<string>`[^`]+`)/giu,
  long: { "```": { end: "```", kind: "string" } },
};

const BY_EXTENSION: Record<string, Language> = {};
const add = (language: Language, extensions: string) => extensions.split(" ").forEach((one) => (BY_EXTENSION[one] = language));
add(JS, "js jsx ts tsx mjs cjs mts cts");
add(JAVA, "java groovy gradle scala");
add(KOTLIN, "kt kts");
add(SWIFT, "swift");
add(CPP, "c h cc cpp cxx hpp hh m mm ino");
add(CSHARP, "cs");
add(GO, "go");
add(RUST, "rs");
add(PHP, "php");
add(c(`${SHARED} abstract as async await covariant deferred dynamic export extension external factory final Function get hide implements int is late library mixin num of on operator part required rethrow sealed set show String sync typedef var with yield bool double`), "dart");
add(PYTHON, "py pyi");
add(RUBY, "rb rake gemspec podspec");
add(SHELL, "sh bash zsh fish env");
add(hash("begin break catch class continue data do else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using while", { long: "<#", more: { "<#": { end: "#>", kind: "comment" } }, loose: true }), "ps1 psm1 psd1");
add(hash("break else FALSE for function if in Inf NA NaN next NULL repeat return TRUE while library"), "r");
add(hash("enum extend fragment implements input interface mutation on query scalar schema subscription type union true false null"), "graphql gql");
add(YAML, "yml yaml");
add(TOML, "toml");
add(INI, "ini cfg conf properties editorconfig gitconfig");
add(TERRAFORM, "tf tfvars hcl");
add(SQL, "sql ddl dml");
add(CSS, "css scss sass less");
add(MARKUP, "html htm xml svg xhtml vue svelte astro xaml csproj props targets plist resx");
add(JSON_, "json jsonc json5 ipynb webmanifest");
add(MARKDOWN, "md markdown mdx");
const BY_NAME: Record<string, Language> = { dockerfile: DOCKER, containerfile: DOCKER, makefile: MAKE, gnumakefile: MAKE, gemfile: RUBY, rakefile: RUBY, podfile: RUBY, jenkinsfile: JAVA, ".gitignore": hash(""), ".gitattributes": hash(""), ".env": SHELL, ".zshrc": SHELL, ".bashrc": SHELL, ".npmrc": INI, ".gitconfig": INI, ".gitmodules": INI, ".prettierrc": JSON_, ".babelrc": JSON_ };

export function languageOf(path: string): Language | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  return BY_NAME[name] ?? BY_NAME[name.split(".")[0]] ?? (name.includes(".") ? BY_EXTENSION[name.slice(name.lastIndexOf(".") + 1)] : undefined) ?? null;
}

/** Longer than this is not written by hand: it is left without colours. */
const LONGEST = 1000;

export function tokenize(language: Language, line: string, open: Open = ""): { tokens: Token[]; open: Open } {
  if (line.length > LONGEST) return { tokens: [{ text: line, kind: null }], open };
  const tokens: Token[] = [];
  const push = (text: string, kind: Kind | null) => {
    if (!text) return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind) last.text += text;
    else tokens.push({ text, kind });
  };
  let at = 0;
  /** Takes what is open up to its end, if it is in this line. */
  const finish = (name: string, from: number): boolean => {
    const { end, kind, escapes } = language.long[name];
    let found = line.indexOf(end, from);
    while (escapes && found > 0 && /(?:^|[^\\])(?:\\\\)*\\$/.test(line.slice(at, found))) found = line.indexOf(end, found + 1);
    const to = found < 0 ? line.length : found + end.length;
    push(line.slice(at, to), kind);
    at = to;
    return found >= 0;
  };
  if (open && !finish(open, 0)) return { tokens, open };
  const { rules } = language;
  while (at < line.length) {
    rules.lastIndex = at;
    const match = rules.exec(line);
    if (!match) break;
    push(line.slice(at, match.index), null);
    at = match.index;
    const text = match[0];
    const groups = match.groups!;
    if (groups.long !== undefined) {
      const name = Object.keys(language.long).find((one) => text.trimStart().startsWith(one))!;
      if (!finish(name, at + (text.length > name.length ? text.length : name.length))) return { tokens, open: name };
      continue;
    }
    if (groups.slash !== undefined) {
      const regex = language.slash && /(?:^|[(,=:[!&|?{};>]|\breturn)\s*$/.test(line.slice(0, at)) ? /^\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[])+\/[a-z]*/.exec(line.slice(at)) : null;
      push(regex?.[0] ?? text, regex ? "string" : null);
      at += regex?.[0].length ?? text.length;
      continue;
    }
    const kind: Kind | null = groups.word !== undefined
      ? (language.words?.has(language.loose ? text.toLowerCase() : text) || (language.loose && language.words?.has(text.toUpperCase())) ? "keyword" : null)
      : (["comment", "string", "number", "keyword", "name"] as const).find((one) => groups[one] !== undefined) ?? null;
    push(text, kind);
    at += text.length;
  }
  push(line.slice(at), null);
  return { tokens, open: "" };
}

/** The lines of one text, one after another. */
export function tokenizeAll(path: string, lines: string[]): (Token[] | null)[] | null {
  const language = languageOf(path);
  if (!language) return null;
  let open: Open = "";
  return lines.map((line) => {
    const done = tokenize(language, line, open);
    open = done.open;
    return done.tokens;
  });
}

/** Two ways of cutting the same text, together: where one changes or the other does. */
export function overlay<T extends { text: string }>(tokens: Token[], spans: T[]): { text: string; kind: Kind | null; span: T }[] {
  const out: { text: string; kind: Kind | null; span: T }[] = [];
  let [t, used] = [0, 0];
  for (const span of spans) {
    let left = span.text.length;
    while (left > 0 && t < tokens.length) {
      const token = tokens[t];
      const n = Math.min(left, token.text.length - used);
      out.push({ text: token.text.slice(used, used + n), kind: token.kind, span });
      left -= n;
      used += n;
      if (used === token.text.length) [t, used] = [t + 1, 0];
    }
  }
  return out;
}
