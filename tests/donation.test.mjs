import test from 'node:test';
import assert from 'node:assert/strict';
import { donationLink } from '../lib/wall/donation.js';

test('the donation control uses a live provider destination without passing tracking or visitor data', () => {
  for (const [value,canonical] of [
    ['https://buy.stripe.com/aB12345cD67890?prefilled_email=private','https://buy.stripe.com/aB12345cD67890'],
    ['https://www.paypal.com/donate/?hosted_button_id=ABCD456789XYZ','https://www.paypal.com/donate?hosted_button_id=ABCD456789XYZ'],
    [' https://paypal.me/CampusArtist/ ','https://paypal.me/CampusArtist'],
    ['https://ko-fi.com/campus_wall#support','https://ko-fi.com/campus_wall']
  ]) assert.equal(donationLink(value),canonical);
});

test('missing or unsafe donation settings leave no payment control', () => {
  for (const value of [null, undefined, {}, '', 'invalid', '//ko-fi.com/artist', 'javascript:alert(1)',
    'http://ko-fi.com/artist', 'https://buy.stripe.com/test_aB12345cD67890','https://ko-fi.com/',
    'https://ko-fi.com/login', 'https://ko-fi.com/manage/payments', 'https://paypal.me/yourname',
    'https://www.sandbox.paypal.com/donate?hosted_button_id=ABCD456789XYZ','https://www.paypal.com/donate',
    'https://ko-fi.com.attacker.example/artist','https://ko-fi.com@attacker.example/artist',
    'https://user:secret@ko-fi.com/artist','https://ko-fi.com:8081/artist']) assert.equal(donationLink(value),null);
});
