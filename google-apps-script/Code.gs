/**
 * Quiz in Aula — Google Forms bridge for the static GitHub Pages site.
 * Deploy as a Web App with: Execute as Me; Who has access: Only myself.
 * The browser submits a normal HTML form POST; no API key or CORS is needed.
 */

const FORMS_API_ROOT = 'https://forms.googleapis.com/v1';

function doPost(e) {
  let formId = null;
  try {
    const payload = JSON.parse(e && e.parameter && e.parameter.payload || '{}');

    const questions = validateQuestions(payload.questions);
    const settings = payload.settings || {};

    // Create as unpublished: respondents cannot access a half-built quiz.
    const created = formsApiRequest('post', '/forms?unpublished=true', {
      info: {
        title: 'Test di prova',
        documentTitle: 'Test di prova'
      }
    });
    formId = created.formId;
    if (!formId) throw new Error('Google non ha restituito l’identificativo del modulo.');

    const requests = [
      {
        updateFormInfo: {
          info: {
            description: 'Quiz autocorrettivo generato da Quiz in Aula. Ogni domanda vale 1 punto. Accedi con il tuo account Google: l’indirizzo verificato viene raccolto automaticamente.'
          },
          updateMask: 'description'
        }
      },
      {
        updateSettings: {
          settings: {
            quizSettings: { isQuiz: true },
            emailCollectionType: 'VERIFIED'
          },
          updateMask: 'quizSettings.isQuiz,emailCollectionType'
        }
      },
      {
        createItem: {
          item: {
            title: 'Nome e cognome',
            questionItem: {
              question: {
                required: true,
                textQuestion: { paragraph: false }
              }
            }
          },
          location: { index: 0 }
        }
      },
      {
        createItem: {
          item: {
            title: 'Domande',
            pageBreakItem: {}
          },
          location: { index: 1 }
        }
      }
    ];

    questions.forEach(function (q, index) {
      requests.push({
        createItem: {
          item: {
            title: (index + 1) + '. ' + q.text,
            questionItem: {
              question: {
                required: true,
                choiceQuestion: {
                  type: 'RADIO',
                  options: q.options.map(function (value) {
                    return { value: value };
                  }),
                  // Google randomizes choices separately for every respondent.
                  shuffle: true
                },
                grading: {
                  pointValue: 1,
                  correctAnswers: {
                    answers: [{ value: q.options[0] }]
                  },
                  whenRight: { text: 'Risposta corretta.' },
                  whenWrong: { text: 'Risposta non corretta.' }
                }
              }
            }
          },
          location: { index: index + 2 }
        }
      });
    });

    // Keep batches comfortably below the API request limit.
    for (let offset = 0; offset < requests.length; offset += 40) {
      formsApiRequest(
        'post',
        '/forms/' + encodeURIComponent(formId) + ':batchUpdate',
        { requests: requests.slice(offset, offset + 40) }
      );
    }

    // Apps Script handles whole-form settings not exposed by the Forms API
    // (question order and the confirmation message). Email collection is
    // deliberately left as VERIFIED, as set above through the Forms API.
    const form = FormApp.openById(formId);
    form.setIsQuiz(true);
    form.setShuffleQuestions(!!settings.shuffleQuestions);
    form.setShowLinkToRespondAgain(false);
    form.setConfirmationMessage(
      'Risposte inviate. Per vedere subito il punteggio e le correzioni, premi “Visualizza punteggio”.'
    );

    // Publish only after all questions and answer keys have been created.
    formsApiRequest(
      'post',
      '/forms/' + encodeURIComponent(formId) + ':setPublishSettings',
      {
        publishSettings: {
          publishState: {
            isPublished: true,
            isAcceptingResponses: true
          }
        },
        updateMask: 'publishState'
      }
    );

    const finalForm = formsApiRequest('get', '/forms/' + encodeURIComponent(formId));
    const responderUrl = finalForm.responderUri || form.getPublishedUrl();
    const editUrl = form.getEditUrl();
    if (!responderUrl || !editUrl) {
      throw new Error('Google non ha restituito i link del modulo.');
    }

    return resultPage(responderUrl, editUrl);
  } catch (error) {
    // If creation failed part-way through, move the incomplete form to Trash.
    if (formId) {
      try { DriveApp.getFileById(formId).setTrashed(true); } catch (ignored) {}
    }
    return errorPage(error && error.message ? error.message : 'Errore sconosciuto durante la creazione del modulo.');
  }
}

function validateQuestions(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 500) {
    throw new Error('Il quiz deve contenere da 1 a 500 domande.');
  }

  return input.map(function (q, index) {
    if (!q || typeof q.text !== 'string' || !q.text.trim() || q.text.length > 1000) {
      throw new Error('Testo non valido nella domanda ' + (index + 1) + '.');
    }
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) {
      throw new Error('La domanda ' + (index + 1) + ' deve avere da 2 a 4 opzioni.');
    }

    const options = q.options.map(function (value) {
      if (typeof value !== 'string' || !value.trim() || value.length > 500) {
        throw new Error('Opzione non valida nella domanda ' + (index + 1) + '.');
      }
      return value.trim();
    });

    if (options.some(function (value, i) { return options.indexOf(value) !== i; })) {
      throw new Error('La domanda ' + (index + 1) + ' contiene opzioni duplicate.');
    }

    return { text: q.text.trim(), options: options };
  });
}

function formsApiRequest(method, path, body) {
  const options = {
    method: method,
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken()
    },
    muteHttpExceptions: true
  };
  if (body != null) {
    options.contentType = 'application/json; charset=utf-8';
    options.payload = JSON.stringify(body);
  }

  const response = UrlFetchApp.fetch(FORMS_API_ROOT + path, options);
  const status = response.getResponseCode();
  const responseText = response.getContentText();
  let data;
  try { data = JSON.parse(responseText || '{}'); }
  catch (e) { data = {}; }

  if (status < 200 || status >= 300) {
    const detail = data.error && data.error.message
      ? data.error.message
      : responseText.slice(0, 900);
    throw new Error('Google Forms API (' + status + '): ' + detail);
  }
  return data;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, function (ch) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
  });
}

function resultPage(responderUrl, editUrl) {
  const student = escapeHtml(responderUrl);
  const editor = escapeHtml(editUrl);
  return HtmlService.createHtmlOutput(
    '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Google Form creato</title><style>' +
    'body{font:16px system-ui,sans-serif;max-width:680px;margin:48px auto;padding:0 20px;color:#172033}' +
    'a{overflow-wrap:anywhere;color:#1769aa}.card{padding:24px;border:1px solid #d8dee8;border-radius:14px}' +
    '.primary{display:inline-block;background:#1769aa;color:white;padding:12px 18px;border-radius:8px;text-decoration:none;margin:12px 0}' +
    '</style></head><body><div class="card"><h1>Google Form creato</h1>' +
    '<p>Il modulo <strong>Test di prova</strong> è stato creato nel tuo Google Drive.</p>' +
    '<p>Condividi questo link con gli studenti:</p><p><a class="primary" href="' + student + '" target="_blank" rel="noopener">Apri il modulo per gli studenti</a></p>' +
    '<p><a href="' + student + '">' + student + '</a></p>' +
    '<hr><p><a href="' + editor + '" target="_blank" rel="noopener">Apri il modulo per modificarlo</a></p>' +
    '<p>Gli studenti devono accedere con il proprio account Google. Il punteggio viene mostrato dopo l’invio.</p>' +
    '</div></body></html>'
  ).setTitle('Google Form creato');
}

function errorPage(message) {
  return HtmlService.createHtmlOutput(
    '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Errore Google Forms</title></head><body style="font:16px system-ui,sans-serif;max-width:680px;margin:48px auto;padding:0 20px">' +
    '<h1>Non è stato possibile creare il modulo</h1><p>' + escapeHtml(message) + '</p>' +
    '<p>Controlla la configurazione Google Apps Script e riprova dalla pagina del quiz.</p></body></html>'
  ).setTitle('Errore Google Forms');
}

function jsonOutput(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Run once from the Apps Script editor to grant scopes and verify the Forms API.
 * A temporary form is moved to Trash immediately afterwards.
 */
function authorizeGoogleForms() {
  let tempForm = null;
  try {
    tempForm = FormApp.create('Quiz in Aula — autorizzazione temporanea');
    const formId = tempForm.getId();
    const check = formsApiRequest('get', '/forms/' + encodeURIComponent(formId));
    if (!check.formId) throw new Error('Google Forms API non ha restituito un formId.');
  } finally {
    if (tempForm) {
      try { DriveApp.getFileById(tempForm.getId()).setTrashed(true); } catch (ignored) {}
    }
  }
}
