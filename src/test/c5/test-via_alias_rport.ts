// C5: via_alias_rport. The Via of every client transaction carries 'alias'
// (RFC 5923) and 'rport' (RFC 3581).

import RegistrarSocket from '../include/RegistrarSocket';
import { header } from '../include/sipMessage';
import { installWebRTC } from '../include/webrtc';
import {
	CalleePeer,
	finish,
	PEER_URI,
	placeCall,
	settle,
	startedUA,
} from './include/peers';

import '../include/common';

const VIA = /^SIP\/2\.0\/WS [^;]+;alias;rport;branch=z9hG4bK\w+$/;

describe('C5: alias and rport in the Via', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('in a REGISTER', async () => {
		const socket = new RegistrarSocket();
		const ua = await startedUA(socket, { register: true });

		await settle();
		await finish(ua);

		expect(header(socket.requests('REGISTER')[0]!, 'Via')).toMatch(VIA);
	});

	test('in an INVITE, its ACK and the BYE', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		await finish(ua, session);

		for (const name of ['INVITE', 'ACK', 'BYE']) {
			expect(header(socket.requests(name)[0]!, 'Via')).toMatch(VIA);
		}
	});

	test('in a MESSAGE', async () => {
		const socket = new CalleePeer();
		const ua = await startedUA(socket);

		ua.sendMessage(PEER_URI, 'hello');

		await settle();
		await finish(ua);

		expect(header(socket.requests('MESSAGE')[0]!, 'Via')).toMatch(VIA);
	});
});
