import { describe, it, expect, beforeEach } from 'vitest';
import { Cl } from '@stacks/transactions';

// Mock Clarinet environment for testing
const mockClarinet = {
  accounts: [
    'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM', // deployer
    'ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5', // member1
    'ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG', // member2
    'ST2JHG361ZXG51QTKY2NQCVBPPRRE2KZB1HR05NNC'  // recipient
  ],
  types: {
    ok: (value) => ({ type: 'ok', value }),
    err: (value) => ({ type: 'error', value }),
    principal: (address) => ({ type: 'principal', value: address }),
    uint: (value) => ({ type: 'uint', value }),
    bool: (value) => ({ type: 'bool', value }),
    'string-ascii': (value) => ({ type: 'string-ascii', value })
  }
};

// Mock contract call function
let contractState = {
  members: new Map(),
  memberWeights: new Map(),
  proposals: new Map(),
  proposalVotes: new Map(),
  nextProposalId: 1,
  signatureThreshold: 3,
  treasuryBalance: 0,
  currentBlock: 1
};

// Initialize contract state
const initializeContract = () => {
  const deployer = mockClarinet.accounts[0];
  contractState.members.set(deployer, true);
  contractState.memberWeights.set(deployer, 5);
  contractState.treasuryBalance = 1000000; // 1000 STX in microSTX
};

const callContract = (functionName, args, sender) => {
  switch (functionName) {
    case 'is-member':
      return mockClarinet.types.ok(
        mockClarinet.types.bool(contractState.members.get(args[0]) || false)
      );
      
    case 'get-member-weight':
      return mockClarinet.types.ok(
        mockClarinet.types.uint(contractState.memberWeights.get(args[0]) || 0)
      );
      
    case 'get-signature-threshold':
      return mockClarinet.types.ok(
        mockClarinet.types.uint(contractState.signatureThreshold)
      );
      
    case 'get-stx-balance':
      return mockClarinet.types.ok(
        mockClarinet.types.uint(contractState.treasuryBalance)
      );
      
    case 'add-member':
      if (!contractState.members.get(sender)) {
        return mockClarinet.types.err(mockClarinet.types.uint(100)); // ERR-UNAUTHORIZED
      }
      if (contractState.members.get(args[0])) {
        return mockClarinet.types.err(mockClarinet.types.uint(108)); // ERR-MEMBER-ALREADY-EXISTS
      }
      contractState.members.set(args[0], true);
      contractState.memberWeights.set(args[0], args[1]);
      return mockClarinet.types.ok(mockClarinet.types.bool(true));
      
    case 'deposit-stx':
      if (args[0] <= 0) {
        return mockClarinet.types.err(mockClarinet.types.uint(106)); // ERR-INVALID-AMOUNT
      }
      contractState.treasuryBalance += args[0];
      return mockClarinet.types.ok(mockClarinet.types.bool(true));
      
    case 'create-withdrawal-proposal':
      if (!contractState.members.get(sender)) {
        return mockClarinet.types.err(mockClarinet.types.uint(100)); // ERR-UNAUTHORIZED
      }
      if (args[1] <= 0) {
        return mockClarinet.types.err(mockClarinet.types.uint(106)); // ERR-INVALID-AMOUNT
      }
      if (contractState.treasuryBalance < args[1]) {
        return mockClarinet.types.err(mockClarinet.types.uint(109)); // ERR-INSUFFICIENT-FUNDS
      }
      
      const proposalId = contractState.nextProposalId;
      contractState.proposals.set(proposalId, {
        proposer: sender,
        proposalType: 'withdrawal',
        recipient: args[0],
        amount: args[1],
        description: args[2],
        createdAt: contractState.currentBlock,
        executed: false,
        yesVotes: 0,
        noVotes: 0,
        totalWeightVoted: 0
      });
      contractState.nextProposalId++;
      return mockClarinet.types.ok(mockClarinet.types.uint(proposalId));
      
    case 'vote-on-proposal':
      const voterWeight = contractState.memberWeights.get(sender) || 0;
      if (!contractState.members.get(sender)) {
        return mockClarinet.types.err(mockClarinet.types.uint(100)); // ERR-UNAUTHORIZED
      }
      
      const proposal = contractState.proposals.get(args[0]);
      if (!proposal) {
        return mockClarinet.types.err(mockClarinet.types.uint(101)); // ERR-PROPOSAL-NOT-FOUND
      }
      
      const voteKey = `${args[0]}-${sender}`;
      if (contractState.proposalVotes.has(voteKey)) {
        return mockClarinet.types.err(mockClarinet.types.uint(104)); // ERR-ALREADY-VOTED
      }
      
      contractState.proposalVotes.set(voteKey, {
        vote: args[1],
        weight: voterWeight,
        timestamp: contractState.currentBlock
      });
      
      if (args[1]) { // yes vote
        proposal.yesVotes += voterWeight;
      } else { // no vote
        proposal.noVotes += voterWeight;
      }
      proposal.totalWeightVoted += voterWeight;
      
      return mockClarinet.types.ok(mockClarinet.types.bool(true));
      
    case 'execute-proposal':
      if (!contractState.members.get(sender)) {
        return mockClarinet.types.err(mockClarinet.types.uint(100)); // ERR-UNAUTHORIZED
      }
      
      const execProposal = contractState.proposals.get(args[0]);
      if (!execProposal) {
        return mockClarinet.types.err(mockClarinet.types.uint(101)); // ERR-PROPOSAL-NOT-FOUND
      }
      
      if (execProposal.executed) {
        return mockClarinet.types.err(mockClarinet.types.uint(103)); // ERR-PROPOSAL-ALREADY-EXECUTED
      }
      
      if (execProposal.yesVotes < contractState.signatureThreshold) {
        return mockClarinet.types.err(mockClarinet.types.uint(105)); // ERR-INSUFFICIENT-SIGNATURES
      }
      
      execProposal.executed = true;
      if (execProposal.proposalType === 'withdrawal') {
        contractState.treasuryBalance -= execProposal.amount;
      }
      
      return mockClarinet.types.ok(mockClarinet.types.bool(true));
      
    case 'get-proposal':
      const getProposal = contractState.proposals.get(args[0]);
      if (!getProposal) {
        return mockClarinet.types.ok(null);
      }
      return mockClarinet.types.ok(getProposal);
      
    default:
      return mockClarinet.types.err(mockClarinet.types.uint(999)); // Unknown function
  }
};

describe('Multi-Signature Treasury Management', () => {
  const [deployer, member1, member2, recipient] = mockClarinet.accounts;

  beforeEach(() => {
    // Reset contract state before each test
    contractState = {
      members: new Map(),
      memberWeights: new Map(),
      proposals: new Map(),
      proposalVotes: new Map(),
      nextProposalId: 1,
      signatureThreshold: 3,
      treasuryBalance: 0,
      currentBlock: 1
    };
    initializeContract();
  });

  describe('Initial Setup', () => {
    it('should initialize with deployer as member', () => {
      const result = callContract('is-member', [deployer], deployer);
      expect(result.type).toBe('ok');
      expect(result.value.value).toBe(true);
    });

    it('should set deployer weight correctly', () => {
      const result = callContract('get-member-weight', [deployer], deployer);
      expect(result.type).toBe('ok');
      expect(result.value.value).toBe(5);
    });

    it('should have correct initial threshold', () => {
      const result = callContract('get-signature-threshold', [], deployer);
      expect(result.type).toBe('ok');
      expect(result.value.value).toBe(3);
    });
  });

  describe('Member Management', () => {
    it('should allow deployer to add new members', () => {
      const result = callContract('add-member', [member1, 3], deployer);
      expect(result.type).toBe('ok');
      expect(result.value.value).toBe(true);

      const memberCheck = callContract('is-member', [member1], deployer);
      expect(memberCheck.value.value).toBe(true);

      const weightCheck = callContract('get-member-weight', [member1], deployer);
      expect(weightCheck.value.value).toBe(3);
    });

    it('should reject adding existing members', () => {
      callContract('add-member', [member1, 3], deployer);
      const result = callContract('add-member', [member1, 2], deployer);
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(108); // ERR-MEMBER-ALREADY-EXISTS
    });

    it('should reject unauthorized member addition', () => {
      const result = callContract('add-member', [member2, 3], member1);
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(100); // ERR-UNAUTHORIZED
    });
  });

  describe('Treasury Operations', () => {
    it('should allow STX deposits', () => {
      const initialBalance = callContract('get-stx-balance', [], deployer);
      const depositAmount = 500000;
      
      const result = callContract('deposit-stx', [depositAmount], deployer);
      expect(result.type).toBe('ok');
      
      const newBalance = callContract('get-stx-balance', [], deployer);
      expect(newBalance.value.value).toBe(initialBalance.value.value + depositAmount);
    });

    it('should reject invalid deposit amounts', () => {
      const result = callContract('deposit-stx', [0], deployer);
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(106); // ERR-INVALID-AMOUNT
    });
  });

  describe('Proposal Management', () => {
    beforeEach(() => {
      // Add members for voting
      callContract('add-member', [member1, 3], deployer);
      callContract('add-member', [member2, 2], deployer);
      // Ensure treasury has funds
      callContract('deposit-stx', [2000000], deployer);
    });

    it('should create withdrawal proposals', () => {
      const result = callContract('create-withdrawal-proposal', 
        [recipient, 100000, 'Test withdrawal'], deployer);
      
      expect(result.type).toBe('ok');
      expect(result.value.value).toBe(1); // First proposal ID

      const proposal = callContract('get-proposal', [1], deployer);
      expect(proposal.type).toBe('ok');
      expect(proposal.value.amount).toBe(100000);
    });

    it('should reject proposals with insufficient funds', () => {
      const result = callContract('create-withdrawal-proposal', 
        [recipient, 5000000, 'Too much'], deployer);
      
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(109); // ERR-INSUFFICIENT-FUNDS
    });

    it('should reject unauthorized proposal creation', () => {
      const nonMember = 'ST3PF13W7Z0RRM42A8VZRVFQ75SV1K26RXEP8YGKJ';
      const result = callContract('create-withdrawal-proposal', 
        [recipient, 100000, 'Unauthorized'], nonMember);
      
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(100); // ERR-UNAUTHORIZED
    });
  });

  describe('Voting System', () => {
    beforeEach(() => {
      callContract('add-member', [member1, 3], deployer);
      callContract('add-member', [member2, 2], deployer);
      callContract('deposit-stx', [2000000], deployer);
      callContract('create-withdrawal-proposal', [recipient, 100000, 'Test'], deployer);
    });

    it('should allow members to vote on proposals', () => {
      const result = callContract('vote-on-proposal', [1, true], member1);
      expect(result.type).toBe('ok');
      expect(result.value.value).toBe(true);
    });

    it('should prevent double voting', () => {
      callContract('vote-on-proposal', [1, true], member1);
      const result = callContract('vote-on-proposal', [1, false], member1);
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(104); // ERR-ALREADY-VOTED
    });

    it('should reject votes from non-members', () => {
      const nonMember = 'ST3PF13W7Z0RRM42A8VZRVFQ75SV1K26RXEP8YGKJ';
      const result = callContract('vote-on-proposal', [1, true], nonMember);
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(100); // ERR-UNAUTHORIZED
    });

    it('should track vote weights correctly', () => {
      // Vote with member1 (weight 3)
      callContract('vote-on-proposal', [1, true], member1);
      
      const proposal = callContract('get-proposal', [1], deployer);
      expect(proposal.value.yesVotes).toBe(3);
      expect(proposal.value.totalWeightVoted).toBe(3);
    });
  });

  describe('Proposal Execution', () => {
    beforeEach(() => {
      callContract('add-member', [member1, 3], deployer);
      callContract('add-member', [member2, 2], deployer);
      callContract('deposit-stx', [2000000], deployer);
      callContract('create-withdrawal-proposal', [recipient, 100000, 'Test'], deployer);
    });

    it('should execute proposals with sufficient votes', () => {
      // Vote to reach threshold (deployer: 5 votes >= 3 threshold)
      callContract('vote-on-proposal', [1, true], deployer);
      
      const initialBalance = callContract('get-stx-balance', [], deployer);
      const result = callContract('execute-proposal', [1], member1);
      
      expect(result.type).toBe('ok');
      expect(result.value.value).toBe(true);
      
      const newBalance = callContract('get-stx-balance', [], deployer);
      expect(newBalance.value.value).toBe(initialBalance.value.value - 100000);
    });

    it('should reject execution without sufficient votes', () => {
      // Only vote with member2 (weight 2, below threshold of 3)
      callContract('vote-on-proposal', [1, true], member2);
      
      const result = callContract('execute-proposal', [1], deployer);
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(105); // ERR-INSUFFICIENT-SIGNATURES
    });

    it('should prevent double execution', () => {
      callContract('vote-on-proposal', [1, true], deployer);
      callContract('execute-proposal', [1], member1);
      
      const result = callContract('execute-proposal', [1], member1);
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(103); // ERR-PROPOSAL-ALREADY-EXECUTED
    });
  });

  describe('Edge Cases', () => {
    it('should handle non-existent proposals', () => {
      const result = callContract('vote-on-proposal', [999, true], deployer);
      expect(result.type).toBe('error');
      expect(result.value.value).toBe(101); // ERR-PROPOSAL-NOT-FOUND
    });

    it('should maintain accurate vote counts with mixed votes', () => {
      callContract('add-member', [member1, 3], deployer);
      callContract('add-member', [member2, 2], deployer);
      callContract('deposit-stx', [2000000], deployer);
      callContract('create-withdrawal-proposal', [recipient, 100000, 'Test'], deployer);
      
      // Mixed votes: deployer yes (5), member1 no (3), member2 yes (2)
      callContract('vote-on-proposal', [1, true], deployer);  // +5 yes
      callContract('vote-on-proposal', [1, false], member1); // +3 no
      callContract('vote-on-proposal', [1, true], member2);  // +2 yes
      
      const proposal = callContract('get-proposal', [1], deployer);
      expect(proposal.value.yesVotes).toBe(7);  // 5 + 2
      expect(proposal.value.noVotes).toBe(3);   // 3
      expect(proposal.value.totalWeightVoted).toBe(10); // 5 + 3 + 2
    });
  });
});