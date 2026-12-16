import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {CAMPUS_EMAIL_DOMAINS,campusEmailEligible,campusWelcomeMailbox} from '../public/campus-email.js';

test('campus mailbox matching uses exact domains and keeps enrollment identities separate',()=>{
  for(const domain of CAMPUS_EMAIL_DOMAINS)assert.equal(campusEmailEligible('  User@'+domain.toUpperCase()+'  '),true);
  for(const email of ['a@school.edu','a@arbitrary.northeastern.edu','a@northeastern.edu.example','a@b@neu.edu',
    '@neu.edu','+tag@neu.edu','a b@neu.edu','a@neu.edu.','A <a@neu.edu>','',null])assert.equal(campusEmailEligible(email),false);
  assert.equal(campusWelcomeMailbox('S.T+one@HUSKY.NEU.EDU'),'s.t@northeastern.edu');
  assert.equal(campusWelcomeMailbox('s.t+two@neu.edu'),'s.t@neu.edu');
  assert.notEqual(campusWelcomeMailbox('st@nulondon.ac.uk'),campusWelcomeMailbox('s.t@nulondon.ac.uk'));
  assert.notEqual(campusWelcomeMailbox('alex@mills.edu'),campusWelcomeMailbox('alex@northeastern.edu'));
});

test('the receipt migration reserves old verified rewards including redeemed coupons and rolling old-Worker grants',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE members(id TEXT PRIMARY KEY,wallet TEXT NOT NULL); CREATE TABLE email_identities(email TEXT PRIMARY KEY,member_id TEXT UNIQUE);');
  const add=(id,email,coupons=[])=>{
    db.prepare('INSERT INTO members VALUES(?,?)').run(id,JSON.stringify({coupons}));
    if(email)db.prepare('INSERT INTO email_identities VALUES(?,?)').run(email,id);
  };
  add('old1','sam+old@husky.neu.edu');
  add('old2','sam@northeastern.edu',[{id:'unspent',reason:'Northeastern email',amount:50}]);
  add('unverified',null);
  add('london','sam@nulondon.ac.uk');
  const oldWallets=db.prepare('SELECT wallet FROM members ORDER BY id').all();
  db.exec(readFileSync(new URL('../drizzle/0010_campus_welcome_receipts.sql',import.meta.url),'utf8'));
  assert.deepEqual(db.prepare('SELECT mailbox FROM campus_welcome_receipts').all().map(r=>r.mailbox),['sam@northeastern.edu']);
  assert.deepEqual(db.prepare('SELECT wallet FROM members ORDER BY id').all(),oldWallets);
  add('rolling','alex+old@NORTHEASTERN.EDU',[{reason:'Northeastern email',amount:50}]);
  assert.equal(db.prepare("SELECT member_id FROM campus_welcome_receipts WHERE mailbox='alex@northeastern.edu'").get().member_id,'rolling');
  db.close();
});
