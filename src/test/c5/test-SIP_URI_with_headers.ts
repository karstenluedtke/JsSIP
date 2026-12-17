// C5: SIP_URI_with_headers. An addr-spec (a URI without angle brackets) may
// carry URI parameters and URI header fields, as in a Refer-To of a C5
// server.

import { Grammar, NameAddrHeader } from '../../JsSIP';
import { expectDefined } from '../include/expect';

import '../include/common';

describe('C5: URI header fields in an addr-spec', () => {
	test('a Refer-To with URI parameters and header fields', () => {
		const data = Grammar.parse(
			'sip:bob@example.com;transport=udp?Replaces=abc%3Bto-tag%3D1',
			'Refer_To'
		);

		expect(data).not.toBe(-1);
		expectDefined(data.uri);
		expect(data.uri.user).toBe('bob');
		expect(data.uri.getParam('transport')).toBe('udp');
		// Kept escaped, as received.
		expect(data.uri.getHeader('Replaces')).toEqual(['abc%3Bto-tag%3D1']);
	});

	test('a To with URI header fields', () => {
		const data = Grammar.parse('sip:bob@example.com?X-Foo=1', 'To');

		expect(data).not.toBe(-1);
		expect(data.uri.toString()).toBe('sip:bob@example.com?X-Foo=1');
	});

	test('without header fields, parameters still belong to the header field', () => {
		const name = Grammar.parse('sip:bob@example.com;tag=1234', 'To');

		expect(name).toBeInstanceOf(NameAddrHeader);
		expect(name.uri.toString()).toBe('sip:bob@example.com');
		expect(name.getParam('tag')).toBe('1234');
	});
});
