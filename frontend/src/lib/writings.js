const publicUrl = process.env.PUBLIC_URL && process.env.PUBLIC_URL !== '.'
  ? process.env.PUBLIC_URL
  : '';

export const withPublicUrl = (url = '') => {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith(publicUrl) || !url.startsWith('/')) return url;
  return `${publicUrl}${url}`;
};

const parseFrontmatter = (rawMarkdown) => {
  const frontmatterMatch = rawMarkdown.match(/^---\n([\s\S]*?)\n---\n?/);

  if (!frontmatterMatch) {
    return { metadata: {}, content: rawMarkdown.trim() };
  }

  const metadata = frontmatterMatch[1]
    .split('\n')
    .reduce((acc, line) => {
      const separatorIndex = line.indexOf(':');
      if (separatorIndex === -1) return acc;

      const key = line.slice(0, separatorIndex).trim();
      let value = line.slice(separatorIndex + 1).trim();

      if (!key) return acc;

      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      if (value === 'true') value = true;
      if (value === 'false') value = false;

      acc[key] = value;
      return acc;
    }, {});

  const content = rawMarkdown.slice(frontmatterMatch[0].length).trim();
  return { metadata, content };
};

const parseComparableDate = (value) => {
  const normalizedValue = String(value || '').trim();
  const monthYearMatch = normalizedValue.match(/^([A-Za-z]+)\s+(\d{4})$/);

  if (monthYearMatch) {
    const [, monthName, year] = monthYearMatch;
    const monthIndex = [
      'january',
      'february',
      'march',
      'april',
      'may',
      'june',
      'july',
      'august',
      'september',
      'october',
      'november',
      'december'
    ].indexOf(monthName.toLowerCase());

    if (monthIndex !== -1) {
      return Date.UTC(Number(year), monthIndex, 1);
    }
  }

  const timestamp = Date.parse(normalizedValue);
  return Number.isNaN(timestamp) ? 0 : timestamp;
};

const sortLatestFirst = (writings) => (
  [...writings].sort((a, b) => b.sortDate - a.sortDate || a.title.localeCompare(b.title))
);

const parseWritingFile = async (modulePath, sourceKey, category) => {
  const response = await fetch(modulePath);
  if (!response.ok) {
    throw new Error(`Failed to load writing file: ${modulePath}`);
  }

  const rawMarkdown = await response.text();
  const { metadata, content } = parseFrontmatter(rawMarkdown);
  const fileSlug = sourceKey.split('/').pop()?.replace(/\.md$/, '') || '';

  const writing = {
    id: metadata.id || fileSlug,
    slug: fileSlug,
    title: metadata.title || fileSlug,
    date: metadata.date || '',
    excerpt: metadata.excerpt || '',
    readTime: metadata.readTime || '',
    externalUrl: withPublicUrl(metadata.externalUrl || ''),
    category,
    content
  };

  writing.sortDate = parseComparableDate(writing.date);
  return writing;
};

const loadCategory = async (context, category) => {
  const keys = context.keys();
  const writings = await Promise.all(
    keys.map(async (key) => {
      const modulePath = context(key);
      return parseWritingFile(modulePath, key, category);
    })
  );

  return sortLatestFirst(writings);
};

export const loadWritings = async () => {
  const technicalContext = require.context('../content/writings/technical', false, /\.md$/);
  const nonTechnicalContext = require.context('../content/writings/non-technical', false, /\.md$/);

  const [technicalWritings, nonTechnicalWritings] = await Promise.all([
    loadCategory(technicalContext, 'technical'),
    loadCategory(nonTechnicalContext, 'non-technical')
  ]);

  const allWritings = sortLatestFirst([...technicalWritings, ...nonTechnicalWritings]);
  const writingBySlug = allWritings.reduce((acc, writing) => {
    acc[writing.slug] = writing;
    return acc;
  }, {});

  const writingById = allWritings.reduce((acc, writing) => {
    acc[writing.id] = writing;
    return acc;
  }, {});

  return {
    technicalWritings,
    nonTechnicalWritings,
    allWritings,
    writingBySlug,
    writingById
  };
};
