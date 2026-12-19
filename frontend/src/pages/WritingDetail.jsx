import React, { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { portfolioData } from '../mock';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { loadWritings, withPublicUrl } from '../lib/writings';
import ArticleClaps from '../components/ArticleClaps';

const specialBlocks = /(^```[^\n]*\n[\s\S]*?^```[ \t]*$|^\$\$[\s\S]*?\$\$[ \t]*$)/gm;
const figureMarkup = /^!\[([^\]]+)\]\((\/[^\s)]+) "([^"]+)"\)$/;
const tableDivider = /^\|(?:\s*:?-{3,}:?\s*\|)+$/;
const tableCells = (row) => row.slice(1, -1).split('|').map((cell) => cell.trim());

const WritingDetail = () => {
  const { slug, id } = useParams();
  const navigate = useNavigate();
  const lookupKey = slug || id;
  const cleanLookupKey = lookupKey?.replace(/\.[a-f0-9]{8,}$/i, '');
  const [content, setContent] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;

    const fetchContent = async () => {
      try {
        const data = await loadWritings();
        if (!mounted) return;

        const writing = data.writingBySlug[lookupKey]
          || data.writingById[lookupKey]
          || data.writingBySlug[cleanLookupKey]
          || data.writingById[cleanLookupKey];
        if (!writing) {
          setContent(null);
          return;
        }

        if (slug && lookupKey !== writing.slug) {
          navigate(`/writings/${writing.slug}.html`, { replace: true });
        }

        if (writing.externalUrl) {
          window.location.assign(writing.externalUrl);
          return;
        }

        setContent(writing);
        setError('');
      } catch (loadError) {
        if (mounted) {
          setError('Unable to load this writing right now.');
        }
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    };

    fetchContent();
    return () => {
      mounted = false;
    };
  }, [lookupKey, cleanLookupKey, navigate, slug]);

  useEffect(() => {
    if (content) {
      renderMath();
    }
  }, [content]);

  const renderMath = () => {
    // Render display math ($$...$$)
    const displayMathElements = document.querySelectorAll('.math-display');
    displayMathElements.forEach(elem => {
      const math = elem.textContent;
      try {
        katex.render(math, elem, {
          displayMode: true,
          throwOnError: false
        });
      } catch (e) {
        console.error('KaTeX rendering error:', e);
      }
    });

    // Render inline math ($...$)
    const inlineMathElements = document.querySelectorAll('.math-inline');
    inlineMathElements.forEach(elem => {
      const math = elem.textContent;
      try {
        katex.render(math, elem, {
          displayMode: false,
          throwOnError: false
        });
      } catch (e) {
        console.error('KaTeX rendering error:', e);
      }
    });
  };

  const processContent = (text) => {
    if (!text) return [];
    
    // Split by display math blocks ($$...$$)
    const parts = text.split(/(\$\$[\s\S]*?\$\$)/);
    const result = [];
    
    parts.forEach((part, idx) => {
      if (part.startsWith('$$') && part.endsWith('$$')) {
        const math = part.slice(2, -2).trim();
        result.push(<div key={`math-${idx}`} className="math-display">{math}</div>);
      } else {
        // Process inline math ($...$)
        const inlineParts = part.split(/(\$[^$]+\$)/);
        const inlineResult = inlineParts.map((inlinePart, inlineIdx) => {
          if (inlinePart.startsWith('$') && inlinePart.endsWith('$') && !inlinePart.startsWith('$$')) {
            const math = inlinePart.slice(1, -1);
            return <span key={`${idx}-${inlineIdx}`} className="math-inline">{math}</span>;
          }
          const linkedText = inlinePart.split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g).map((textPart, textIdx) => {
            const link = textPart.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
            return link
              ? <a key={textIdx} href={link[2]}>{link[1]}</a>
              : textPart;
          });
          return <span key={`${idx}-${inlineIdx}`}>{linkedText}</span>;
        });
        result.push(...inlineResult);
      }
    });
    
    return result;
  };

  const renderMarkdown = (markdown) => {
    if (!markdown) return null;
    
    const elements = [];
    let currentParagraph = [];

    const flushParagraph = () => {
      if (!currentParagraph.length) return;

      const key = elements.length;
      const [firstLine, separator, ...rows] = currentParagraph;
      const figure = currentParagraph.length === 1 && firstLine.match(figureMarkup);

      if (figure) {
        const [, alt, src, caption] = figure;
        const imageUrl = withPublicUrl(src);
        elements.push(
          <figure key={key} className="article-figure">
            <a href={imageUrl} target="_blank" rel="noreferrer">
              <img src={imageUrl} alt={alt} loading="lazy" />
            </a>
            <figcaption>{processContent(caption)}</figcaption>
          </figure>
        );
      } else if (firstLine.startsWith('|') && firstLine.endsWith('|') && tableDivider.test(separator)
        && rows.length && rows.every((row) => row.startsWith('|') && row.endsWith('|'))) {
        const headers = tableCells(firstLine);
        elements.push(
          <div key={key} className="article-table-scroll">
            <table className="article-table">
              <thead>
                <tr>
                  {headers.map((header, index) => <th key={index} scope="col">{processContent(header)}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={index}>
                    {tableCells(row).map((cell, column) => <td key={column}>{processContent(cell)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      } else {
        elements.push(
          <p key={key} className="article-paragraph">
            {processContent(currentParagraph.join(' '))}
          </p>
        );
      }
      currentParagraph = [];
    };

    markdown.split(specialBlocks).forEach((part, index) => {
      if (index % 2 === 1) {
        const block = part.trimEnd();
        const key = elements.length;
        if (block.startsWith('$$')) {
          elements.push(<div key={key} className="math-display">{block.slice(2, -2).trim()}</div>);
          return;
        }

        elements.push(
          <pre key={key} className="article-code"><code>{block.split('\n').slice(1, -1).join('\n')}</code></pre>
        );
        return;
      }

      part.split('\n').forEach((line) => {
        const heading = line.match(/^(#{1,3}) (.+)$/);
        if (heading) {
          flushParagraph();
          const level = heading[1].length;
          const Heading = `h${level}`;
          elements.push(<Heading key={elements.length} className={`article-h${level}`}>{heading[2]}</Heading>);
        } else if (line.trim() === '---') {
          flushParagraph();
          elements.push(<hr key={elements.length} className="article-divider" />);
        } else if (line.trim() === '') {
          flushParagraph();
        } else {
          currentParagraph.push(line);
        }
      });
      flushParagraph();
    });

    return elements;
  };

  if (isLoading) {
    return (
      <div className="portfolio-container">
        <header className="site-header">
          <div className="header-content">
            <Link to="/writings.html" className="back-link">
              <ArrowLeft size={20} />
              <span>Back to Writings</span>
            </Link>
          </div>
        </header>
        <section className="content-section">
          <div className="section-content">
            <p>Loading writing...</p>
          </div>
        </section>
      </div>
    );
  }

  if (error) {
    return (
      <div className="portfolio-container">
        <header className="site-header">
          <div className="header-content">
            <Link to="/writings.html" className="back-link">
              <ArrowLeft size={20} />
              <span>Back to Writings</span>
            </Link>
          </div>
        </header>
        <section className="content-section">
          <div className="section-content">
            <h2>Could not load writing</h2>
            <p>{error}</p>
          </div>
        </section>
      </div>
    );
  }

  if (!content) {
    return (
      <div className="portfolio-container">
        <header className="site-header">
          <div className="header-content">
            <Link to="/writings.html" className="back-link">
              <ArrowLeft size={20} />
              <span>Back to Writings</span>
            </Link>
          </div>
        </header>
        <section className="content-section">
          <div className="section-content">
            <h2>Writing not found</h2>
            <p>The writing you're looking for doesn't exist.</p>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="portfolio-container">
      {/* Header */}
      <header className="site-header">
        <div className="header-content">
          <Link to="/writings.html" className="back-link">
            <ArrowLeft size={20} />
            <span>Back to Writings</span>
          </Link>
        </div>
      </header>

      {/* Article */}
      <article className="article-container">
        <header className="article-header">
          <h1 className="article-title">{content.title}</h1>
          <p className="article-date">{content.date}</p>
        </header>
        <div className="article-content">
          {renderMarkdown(content.content)}
        </div>
        <ArticleClaps slug={content.slug} />
      </article>

      {/* Footer */}
      <footer className="site-footer">
        <p>&copy; {new Date().getFullYear()} {portfolioData.personal.name}. All rights reserved.</p>
      </footer>
    </div>
  );
};

export default WritingDetail;
