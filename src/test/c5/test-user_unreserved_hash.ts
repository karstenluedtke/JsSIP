// C5: user_unreserved_hash. A '#' in the user part, as in the C5 feature
// codes like sip:##298*283@host.

import { Grammar, NameAddrHeader, URI } from '../../JsSIP';
import { expectDefined } from '../include/expect';

import '../include/common';

describe("C5: '#' in the user part", () => {
	test('a URI with a feature code', () => {
		const uri = URI.parse('sip:##298*283@s1.example.com');

		expectDefined(uri);
		expect(uri.user).toBe('##298*283');
		expect(uri.host).toBe('s1.example.com');
	});

	test('a To header field with a feature code', () => {
		const data = Grammar.parse('<sip:##298*283@s1.example.com>', 'To');

		expect(data).not.toBe(-1);
		expect(data.uri.user).toBe('##298*283');
	});

	test('the feature code is escaped when the URI is written', () => {
		const name = NameAddrHeader.parse('<sip:##298*283@s1.example.com>');

		expectDefined(name);
		expect(name.uri.toString()).toBe('sip:%23%23298*283@s1.example.com');
	});
});
