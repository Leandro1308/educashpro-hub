import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = p => fs.readFileSync(p,'utf8');
const links=read('link-tools.js'), app=read('app.js'), account=read('account-center.js');
assert(links.includes('digitalCardForm(page)'));
assert(links.includes('links, businessCard, enabled'));
assert(links.includes('function digitalVcard(page)'));
assert(links.includes('digitalSaveContact'));
assert(links.includes('page.affiliateUrl || page.officialUrl'));
assert(!account.includes('accountDigitalPage') && app.includes('renderDigitalPage,'));
const shell=read('product-shell.js');
assert(shell.includes("row('links',c.links)") && shell.includes('Minha Página Digital'));
assert(links.includes('Minha Página Digital')&&links.includes('My Digital Page')&&links.includes('Mi Página Digital')&&links.includes('Моя цифровая страница'));

console.log('Digital business card wiring OK');
