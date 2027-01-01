import type { AgentOperationsService } from "@/services/db-agent-operations.server";
import type { UserOperationsService } from "@/services/db-user-operations.server";
import type { CourseMemberOperationsService } from "@cvm/core/services/db-course-member-operations.server";
import type { BranchOperationsService } from "@cvm/core/services/db-branch-operations.server";
import type { EditLogService } from "@cvm/core/services/edit-log.server";
import { rpcMethod, type RemoteService, type RpcClient } from "./rpc-client";

export const userService = (client: RpcClient) =>
  ({
    _tag: "UserOperationsService",
    whoami: rpcMethod((json) => client.rpc.user.whoami.$post({ json })),
    createPerson: rpcMethod((json) =>
      client.rpc.user.createPerson.$post({ json })
    ),
    createLoginLink: rpcMethod((json) =>
      client.rpc.user.createLoginLink.$post({ json })
    ),
    listUsers: rpcMethod((json) => client.rpc.user.listUsers.$post({ json })),
    deactivateUser: rpcMethod((json) =>
      client.rpc.user.deactivateUser.$post({ json })
    ),
    reactivateUser: rpcMethod((json) =>
      client.rpc.user.reactivateUser.$post({ json })
    ),
    setAdmin: rpcMethod((json) => client.rpc.user.setAdmin.$post({ json })),
  }) satisfies RemoteService<UserOperationsService>;

export const agentService = (client: RpcClient) =>
  ({
    _tag: "AgentOperationsService",
    createAgent: rpcMethod((json) =>
      client.rpc.agent.createAgent.$post({ json })
    ),
    listAgents: rpcMethod((json) =>
      client.rpc.agent.listAgents.$post({ json })
    ),
    createKey: rpcMethod((json) => client.rpc.agent.createKey.$post({ json })),
    listKeys: rpcMethod((json) => client.rpc.agent.listKeys.$post({ json })),
    revokeKey: rpcMethod((json) => client.rpc.agent.revokeKey.$post({ json })),
  }) satisfies RemoteService<AgentOperationsService>;

export const editLogService = (client: RpcClient) =>
  ({
    _tag: "EditLogService",
    listEdits: rpcMethod((json) =>
      client.rpc["edit-log"].listEdits.$post({ json })
    ),
    recordVideoFileEdit: rpcMethod((json) =>
      client.rpc["edit-log"].recordVideoFileEdit.$post({ json })
    ),
  }) satisfies RemoteService<EditLogService>;

export const courseMemberService = (client: RpcClient) =>
  ({
    _tag: "CourseMemberOperationsService",
    addMember: rpcMethod((json) =>
      client.rpc["course-member"].addMember.$post({ json })
    ),
    setMemberRights: rpcMethod((json) =>
      client.rpc["course-member"].setMemberRights.$post({ json })
    ),
    removeMember: rpcMethod((json) =>
      client.rpc["course-member"].removeMember.$post({ json })
    ),
    listMembers: rpcMethod((json) =>
      client.rpc["course-member"].listMembers.$post({ json })
    ),
  }) satisfies RemoteService<CourseMemberOperationsService>;

export const branchService = (client: RpcClient) =>
  ({
    _tag: "BranchOperationsService",
    listBranches: rpcMethod((json) =>
      client.rpc.branch.listBranches.$post({ json })
    ),
    getBranch: rpcMethod((json) => client.rpc.branch.getBranch.$post({ json })),
    createBranch: rpcMethod((json) =>
      client.rpc.branch.createBranch.$post({ json })
    ),
    deleteBranch: rpcMethod((json) =>
      client.rpc.branch.deleteBranch.$post({ json })
    ),
    renameBranch: rpcMethod((json) =>
      client.rpc.branch.renameBranch.$post({ json })
    ),
    addBranchEditor: rpcMethod((json) =>
      client.rpc.branch.addBranchEditor.$post({ json })
    ),
    removeBranchEditor: rpcMethod((json) =>
      client.rpc.branch.removeBranchEditor.$post({ json })
    ),
    getBranchStatus: rpcMethod((json) =>
      client.rpc.branch.getBranchStatus.$post({ json })
    ),
    getBranchDiff: rpcMethod((json) =>
      client.rpc.branch.getBranchDiff.$post({ json })
    ),
    updateFromMain: rpcMethod((json) =>
      client.rpc.branch.updateFromMain.$post({ json })
    ),
    listConflicts: rpcMethod((json) =>
      client.rpc.branch.listConflicts.$post({ json })
    ),
    resolveConflict: rpcMethod((json) =>
      client.rpc.branch.resolveConflict.$post({ json })
    ),
    openChangeRequest: rpcMethod((json) =>
      client.rpc.branch.openChangeRequest.$post({ json })
    ),
    listChangeRequests: rpcMethod((json) =>
      client.rpc.branch.listChangeRequests.$post({ json })
    ),
    getChangeRequest: rpcMethod((json) =>
      client.rpc.branch.getChangeRequest.$post({ json })
    ),
    diffChangeRequest: rpcMethod((json) =>
      client.rpc.branch.diffChangeRequest.$post({ json })
    ),
    mergeChangeRequest: rpcMethod((json) =>
      client.rpc.branch.mergeChangeRequest.$post({ json })
    ),
    closeChangeRequest: rpcMethod((json) =>
      client.rpc.branch.closeChangeRequest.$post({ json })
    ),
  }) satisfies RemoteService<BranchOperationsService>;
